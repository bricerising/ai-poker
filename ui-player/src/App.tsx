import { useEffect, useMemo, useState } from "react";
import type { KeycloakInstance } from "keycloak-js";
import {
  addPlayer,
  createGame,
  deal,
  getGame,
  getCurrentPlayer,
  recordAction,
  reset,
  startGame,
  setAccessToken,
  type GameState,
} from "./api";
import { initAuth } from "./auth";

type Status = { tone: "idle" | "error" | "success"; message: string };

const EMPTY_GAME: GameState = {
  players: [],
  deckCount: 0,
  community: [],
  stage: "waiting",
  currentTurnSeat: null,
  dealerSeat: null,
  smallBlindSeat: null,
  bigBlindSeat: null,
  isCreator: false,
};

const STORAGE_KEY = "poker:lastGameId";

export default function App() {
  const [gameIdInput, setGameIdInput] = useState("");
  const [gameState, setGameState] = useState<GameState>(EMPTY_GAME);
  const [status, setStatus] = useState<Status>({ tone: "idle", message: "Sign in to begin." });
  const [playerId, setPlayerId] = useState<number | null>(null);
  const [playerSeat, setPlayerSeat] = useState("");
  const [authName, setAuthName] = useState<string | null>(null);
  const [authClient, setAuthClient] = useState<KeycloakInstance | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const gameId = useMemo(() => Number(gameIdInput), [gameIdInput]);
  const playerState = useMemo(() => {
    if (!playerId) {
      return null;
    }
    return gameState.players.find((player) => player.id === playerId) ?? null;
  }, [gameState.players, playerId]);

  const isTurn = playerState?.seat === gameState.currentTurnSeat;
  const isDealer = playerState?.seat === gameState.dealerSeat;

  useEffect(() => {
    void initialize();
  }, []);

  useEffect(() => {
    if (!authClient || !authName) {
      return;
    }
    if (!Number.isFinite(gameId)) {
      return;
    }
    let eventSource: EventSource | null = null;
    let isActive = true;

    const openStream = async () => {
      try {
        await authClient.updateToken(30);
      } catch {
        return;
      }
      const token = authClient.token;
      if (!token || !isActive) {
        return;
      }
      const baseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:3000";
      const streamUrl = `${baseUrl}/games/${gameId}/stream?token=${encodeURIComponent(token)}`;
      eventSource = new EventSource(streamUrl);
      eventSource.addEventListener("game", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { game: GameState };
          setGameState(data.game);
          if (!playerId) {
            void refreshPlayerSeat(gameId);
          }
        } catch {
          return;
        }
      });
      eventSource.onerror = () => {
        eventSource?.close();
      };
    };

    void openStream();
    return () => {
      isActive = false;
      eventSource?.close();
    };
  }, [authClient, authName, gameId, playerId]);

  async function initialize(): Promise<void> {
    const auth = await initAuth();
    if (auth.status === "authenticated") {
      setAccessToken(auth.token);
      setAuthName(auth.username);
      setAuthClient(auth.client);
      setStatus({ tone: "success", message: "Signed in." });
      const storedGameId = loadStoredGameId();
      if (storedGameId) {
        setGameIdInput(String(storedGameId));
        await handleLoadGame(storedGameId);
      }
      return;
    }
    setAccessToken(null);
    setAuthClient(auth.client);
    if (auth.error) {
      setStatus({ tone: "error", message: auth.error });
      return;
    }
    setStatus({ tone: "idle", message: "Sign in to begin." });
  }

  async function handleLogin(): Promise<void> {
    if (!authClient) {
      return;
    }
    await authClient.login();
  }

  async function handleLogout(): Promise<void> {
    if (!authClient) {
      return;
    }
    await authClient.logout();
  }

  async function handleLoadGame(forcedGameId?: number): Promise<void> {
    const resolvedGameId = forcedGameId ?? gameId;
    if (!Number.isFinite(resolvedGameId)) {
      setStatus({ tone: "error", message: "Enter a valid game id." });
      return;
    }
    setIsBusy(true);
    const result = await getGame(resolvedGameId);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setGameState(result.value.game);
    setStatus({ tone: "success", message: `Loaded game ${resolvedGameId}.` });
    storeGameId(resolvedGameId);
    const playerResult = await getCurrentPlayer(resolvedGameId);
    if (playerResult.ok) {
      setPlayerId(playerResult.value.player.id);
    } else {
      setPlayerId(null);
    }
  }

  async function refreshPlayerSeat(gameId: number): Promise<void> {
    const playerResult = await getCurrentPlayer(gameId);
    if (playerResult.ok) {
      setPlayerId(playerResult.value.player.id);
    }
  }

  function storeGameId(gameId: number): void {
    localStorage.setItem(STORAGE_KEY, String(gameId));
  }

  function loadStoredGameId(): number | null {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  async function handleCreateGame(): Promise<void> {
    setIsBusy(true);
    const result = await createGame();
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setGameIdInput(String(result.value.gameId));
    setStatus({ tone: "success", message: `Created game ${result.value.gameId}.` });
    await handleLoadGame(result.value.gameId);
  }

  async function handleStartGame(): Promise<void> {
    if (!Number.isFinite(gameId)) {
      setStatus({ tone: "error", message: "Enter a valid game id." });
      return;
    }
    setIsBusy(true);
    const result = await startGame(gameId);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setStatus({ tone: "success", message: "Game started. Dealer assigned." });
    await handleLoadGame(gameId);
  }

  async function handleJoinGame(): Promise<void> {
    if (!Number.isFinite(gameId)) {
      setStatus({ tone: "error", message: "Enter a valid game id." });
      return;
    }
    if (!authName) {
      setStatus({ tone: "error", message: "Sign in to join." });
      return;
    }
    const seatValue = playerSeat.trim();
    const seat = seatValue ? Number(seatValue) : undefined;
    if (seatValue && (!Number.isFinite(seat) || seat <= 0)) {
      setStatus({ tone: "error", message: "Seat must be a positive number." });
      return;
    }
    setIsBusy(true);
    const result = await addPlayer(gameId, authName, seat);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setPlayerId(result.value.playerId);
    setStatus({ tone: "success", message: "Joined the game." });
    await handleLoadGame(gameId);
  }

  async function handleAction(action: string): Promise<void> {
    if (!Number.isFinite(gameId) || !playerId) {
      setStatus({ tone: "error", message: "Join a game first." });
      return;
    }
    setIsBusy(true);
    const result = await recordAction(gameId, playerId, action);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setStatus({ tone: "success", message: `Action sent: ${action}.` });
    await handleLoadGame();
  }

  async function handleDealFlow(
    label: string,
    action: (gameId: number) => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>
  ): Promise<void> {
    if (!Number.isFinite(gameId)) {
      setStatus({ tone: "error", message: "Enter a valid game id." });
      return;
    }
    setIsBusy(true);
    const result = await action(gameId);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setStatus({ tone: "success", message: `${label} complete.` });
    await handleLoadGame();
  }

  return (
    <div className="app">
      <header>
        <div>
          <p className="eyebrow">Player Console</p>
          <h1>Texas Hold'em Player</h1>
          {authName ? <p className="muted">Signed in as {authName}</p> : null}
        </div>
        <div className="header-actions">
          {authClient ? (
            <button className="ghost" onClick={authName ? handleLogout : handleLogin}>
              {authName ? "Sign out" : "Sign in"}
            </button>
          ) : null}
          <div className={`status status--${status.tone}`}>
            <span>{status.message}</span>
          </div>
        </div>
      </header>

      <section className="panel">
        <div className="grid two">
          <div className="field">
            <label htmlFor="gameId">Game ID</label>
            <input
              id="gameId"
              value={gameIdInput}
              onChange={(event) => setGameIdInput(event.target.value)}
              placeholder="1"
            />
          </div>
          <div className="field">
            <label>&nbsp;</label>
            <button onClick={handleLoadGame} disabled={isBusy || !authName}>
              Load Game
            </button>
          </div>
        </div>
        <div className="grid two">
          <div className="field">
            <label>&nbsp;</label>
            <button onClick={handleCreateGame} disabled={isBusy || !authName}>
              Create Game
            </button>
          </div>
        </div>

        <div className="grid two">
          <div className="field">
            <label htmlFor="seat">Seat (1-8)</label>
            <input
              id="seat"
              value={playerSeat}
              onChange={(event) => setPlayerSeat(event.target.value)}
              placeholder="Optional"
            />
          </div>
          <div className="field">
            <label>&nbsp;</label>
            <button onClick={handleJoinGame} disabled={isBusy || !authName}>
              Join Game
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel__header">
          <h2>Your Seat</h2>
          <p className="muted">{playerState ? `Seat ${playerState.seat}` : "Not seated"}</p>
        </div>
        <div className="player-info">
          <div>
            <strong>Cards</strong>
            <p>{playerState?.cards ? playerState.cards.join(", ") : "No cards yet."}</p>
          </div>
          <div>
            <strong>Stage</strong>
            <p>{gameState.stage}</p>
          </div>
          <div>
            <strong>Current Turn</strong>
            <p>{gameState.currentTurnSeat ? `Seat ${gameState.currentTurnSeat}` : "Waiting"}</p>
          </div>
          <div>
            <strong>Dealer</strong>
            <p>{gameState.dealerSeat ? `Seat ${gameState.dealerSeat}` : "Unassigned"}</p>
          </div>
          <div>
            <strong>Small Blind</strong>
            <p>{gameState.smallBlindSeat ? `Seat ${gameState.smallBlindSeat}` : "Unassigned"}</p>
          </div>
          <div>
            <strong>Big Blind</strong>
            <p>{gameState.bigBlindSeat ? `Seat ${gameState.bigBlindSeat}` : "Unassigned"}</p>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel__header">
          <h2>Community Cards</h2>
          <p className="muted">{gameState.deckCount} cards left in deck</p>
        </div>
        <div className="community">
          {gameState.community.length > 0 ? (
            gameState.community.map((card) => (
              <span key={card} className="card">
                {card}
              </span>
            ))
          ) : (
            <p className="muted">No community cards yet.</p>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel__header">
          <h2>Actions</h2>
          <p className="muted">{isTurn ? "Your turn" : "Waiting for your turn"}</p>
        </div>
        <div className="actions">
          <button onClick={() => handleAction("check")} disabled={!isTurn || isBusy}>
            Check
          </button>
          <button onClick={() => handleAction("call")} disabled={!isTurn || isBusy}>
            Call
          </button>
          <button onClick={() => handleAction("fold")} disabled={!isTurn || isBusy}>
            Fold
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel__header">
          <h2>Dealer Controls</h2>
          <p className="muted">
            {gameState.dealerSeat
              ? isDealer
                ? "You are the dealer"
                : "Dealer only"
              : gameState.isCreator
              ? "You can start the game"
              : "Waiting for the creator to start"}
          </p>
        </div>
        <p className="muted">
          Flop, turn, river, and showdown auto-advance once all active players act.
        </p>
        <div className="actions">
          <button
            onClick={handleStartGame}
            disabled={!gameState.isCreator || Boolean(gameState.dealerSeat) || isBusy}
          >
            Start Game
          </button>
          <button onClick={() => handleDealFlow("Deal", deal)} disabled={!isDealer || isBusy}>
            Deal
          </button>
          <button onClick={() => handleDealFlow("Reset", reset)} disabled={!isDealer || isBusy}>
            Reset
          </button>
        </div>
      </section>
    </div>
  );
}
