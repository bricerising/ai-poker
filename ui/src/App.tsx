import { useEffect, useMemo, useState } from "react";
import {
  addPlayer,
  createGame,
  deal,
  flop,
  getGame,
  listGames,
  reset,
  river,
  showdown,
  turn,
  setAccessToken,
  type GameState,
  type GameSummary,
} from "./api";
import { HAND_RANKINGS, RULE_SECTIONS } from "./rules";
import type { KeycloakInstance } from "keycloak-js";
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
  pot: 0,
  currentBet: 0,
  minRaise: 0,
  lastAggressorSeat: null,
  lastWinners: [],
  handId: 0,
  isCreator: false,
};

export default function App() {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [activeGameId, setActiveGameId] = useState<number | null>(null);
  const [gameState, setGameState] = useState<GameState>(EMPTY_GAME);
  const [status, setStatus] = useState<Status>({ tone: "idle", message: "Ready." });
  const [playerName, setPlayerName] = useState("");
  const [playerSeat, setPlayerSeat] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [authName, setAuthName] = useState<string | null>(null);
  const [authClient, setAuthClient] = useState<KeycloakInstance | null>(null);
  const isAuthenticated = Boolean(authName);

  const activeGameLabel = useMemo(() => {
    if (!activeGameId) {
      return "No game selected";
    }
    return `Game ${activeGameId}`;
  }, [activeGameId]);

  useEffect(() => {
    void initialize();
  }, []);

  async function initialize(): Promise<void> {
    const auth = await initAuth();
    if (auth.status === "authenticated") {
      setAccessToken(auth.token);
      setAuthName(auth.username);
      setAuthClient(auth.client);
      await refreshGames();
      return;
    }
    setAccessToken(null);
    setAuthClient(auth.client);
    if (auth.error) {
      setStatus({ tone: "error", message: auth.error });
      return;
    }
    setStatus({ tone: "idle", message: "Sign in to manage games." });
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

  async function refreshGames(): Promise<void> {
    const result = await listGames();
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setGames(result.value.games);
  }

  async function handleCreateGame(): Promise<void> {
    setIsBusy(true);
    const result = await createGame();
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setStatus({ tone: "success", message: `Created game ${result.value.gameId}.` });
    setActiveGameId(result.value.gameId);
    await refreshGames();
    await loadGame(result.value.gameId);
  }

  async function loadGame(gameId: number): Promise<void> {
    setIsBusy(true);
    const result = await getGame(gameId);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setGameState(result.value.game);
    setStatus({ tone: "success", message: `Loaded game ${gameId}.` });
    setActiveGameId(gameId);
  }

  async function handleAddPlayer(): Promise<void> {
    if (!activeGameId) {
      setStatus({ tone: "error", message: "Select a game first." });
      return;
    }
    const name = playerName.trim();
    if (!name) {
      setStatus({ tone: "error", message: "Player name is required." });
      return;
    }
    const seatValue = playerSeat.trim();
    const seat = seatValue ? Number(seatValue) : undefined;
    if (seatValue && (!Number.isFinite(seat) || seat <= 0)) {
      setStatus({ tone: "error", message: "Seat must be a positive number." });
      return;
    }
    setIsBusy(true);
    const result = await addPlayer(activeGameId, name, seat);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setPlayerName("");
    setPlayerSeat("");
    setStatus({ tone: "success", message: "Player added." });
    await loadGame(activeGameId);
  }

  async function runAction(
    label: string,
    action: (gameId: number) => Promise<{ ok: true } | { ok: false; error: string }>
  ): Promise<void> {
    if (!activeGameId) {
      setStatus({ tone: "error", message: "Select a game first." });
      return;
    }
    setIsBusy(true);
    const result = await action(activeGameId);
    setIsBusy(false);
    if (!result.ok) {
      setStatus({ tone: "error", message: result.error });
      return;
    }
    setStatus({ tone: "success", message: `${label} complete.` });
    await loadGame(activeGameId);
  }

  async function handleDeal(): Promise<void> {
    await runAction("Deal", deal);
  }

  async function handleFlop(): Promise<void> {
    await runAction("Flop", flop);
  }

  async function handleTurn(): Promise<void> {
    await runAction("Turn", turn);
  }

  async function handleRiver(): Promise<void> {
    await runAction("River", river);
  }

  async function handleShowdown(): Promise<void> {
    await runAction("Showdown", showdown);
  }

  async function handleReset(): Promise<void> {
    await runAction("Reset", reset);
  }

  return (
    <div className="app">
      <header>
        <div>
          <p className="eyebrow">AI Poker UI</p>
          <h1>Texas Hold'em Control Room</h1>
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
        <div className="panel__header">
          <h2>Games</h2>
          <button onClick={refreshGames} disabled={isBusy || !isAuthenticated}>
            Refresh
          </button>
        </div>
        <div className="game-list">
          {games.length === 0 ? (
            <p className="muted">No games yet.</p>
          ) : (
            games.map((game) => (
              <button
                key={game.id}
                className={game.id === activeGameId ? "game-pill active" : "game-pill"}
                onClick={() => loadGame(game.id)}
                disabled={isBusy}
              >
                Game {game.id}
                <span className="game-pill__meta">{new Date(game.createdAt).toLocaleString()}</span>
              </button>
            ))
          )}
        </div>
        <button className="primary" onClick={handleCreateGame} disabled={isBusy || !isAuthenticated}>
          Create Game
        </button>
      </section>

      <section className="panel">
        <div className="panel__header">
          <h2>Active Game</h2>
          <p className="muted">{activeGameLabel}</p>
        </div>
        <div className="grid two">
          <div>
            <h3>Players</h3>
            <div className="players">
              {gameState.players.length === 0 ? (
                <p className="muted">No players yet.</p>
              ) : (
                gameState.players.map((player) => (
                  <div key={player.seat} className="player-card">
                    <div>
                      <strong>
                        Seat {player.seat}: {player.name}
                      </strong>
                    </div>
                    <div className="muted">
                      {player.cards ? player.cards.join(", ") : "No cards yet"}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
          <div>
            <h3>Community</h3>
            <div className="community">
              {gameState.community.length > 0 ? (
                gameState.community.map((card) => (
                  <span key={card} className="card">
                    {card}
                  </span>
                ))
              ) : (
                <p className="muted">No community cards.</p>
              )}
            </div>
            <div className="stack">
              <div className="stat">
                <span>Stage</span>
                <strong>{gameState.stage}</strong>
              </div>
              <div className="stat">
                <span>Deck</span>
                <strong>{gameState.deckCount} cards</strong>
              </div>
              <div className="stat">
                <span>Turn</span>
                <strong>
                  {gameState.currentTurnSeat ? `Seat ${gameState.currentTurnSeat}` : "Waiting"}
                </strong>
              </div>
              <div className="stat">
                <span>Dealer</span>
                <strong>{gameState.dealerSeat ? `Seat ${gameState.dealerSeat}` : "Unassigned"}</strong>
              </div>
              <div className="stat">
                <span>Small Blind</span>
                <strong>
                  {gameState.smallBlindSeat ? `Seat ${gameState.smallBlindSeat}` : "Unassigned"}
                </strong>
              </div>
              <div className="stat">
                <span>Big Blind</span>
                <strong>
                  {gameState.bigBlindSeat ? `Seat ${gameState.bigBlindSeat}` : "Unassigned"}
                </strong>
              </div>
            </div>
          </div>
        </div>

        <div className="grid three">
          <div className="field">
            <label htmlFor="playerName">Player Name</label>
            <input
              id="playerName"
              value={playerName}
              onChange={(event) => setPlayerName(event.target.value)}
              placeholder="Alice"
            />
          </div>
          <div className="field">
            <label htmlFor="playerSeat">Seat (1-8)</label>
            <input
              id="playerSeat"
              value={playerSeat}
              onChange={(event) => setPlayerSeat(event.target.value)}
              placeholder="1"
            />
          </div>
          <div className="field">
            <label>&nbsp;</label>
            <button onClick={handleAddPlayer} disabled={isBusy || !isAuthenticated}>
              Add Player
            </button>
          </div>
        </div>

        <div className="actions">
          <button onClick={handleDeal} disabled={isBusy || !isAuthenticated}>
            Deal
          </button>
          <button onClick={handleFlop} disabled={isBusy || !isAuthenticated}>
            Flop
          </button>
          <button onClick={handleTurn} disabled={isBusy || !isAuthenticated}>
            Turn
          </button>
          <button onClick={handleRiver} disabled={isBusy || !isAuthenticated}>
            River
          </button>
          <button onClick={handleShowdown} disabled={isBusy || !isAuthenticated}>
            Showdown
          </button>
          <button onClick={handleReset} disabled={isBusy || !isAuthenticated}>
            Reset
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel__header">
          <h2>Texas Hold'em Rules</h2>
          <p className="muted">Standard 52-card deck, no wild cards.</p>
        </div>
        <div className="rules">
          <h3>Poker Hands</h3>
          <ol>
            {HAND_RANKINGS.map((hand) => (
              <li key={hand.name}>
                <strong>{hand.name}</strong> - {hand.description}
              </li>
            ))}
          </ol>
          {RULE_SECTIONS.map((section) => (
            <div key={section.title}>
              <h3>{section.title}</h3>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
