import type { PokerDb } from "./db";
import type {
  CreateGameOptions,
  GameRecord,
  GameRepository,
  GameStage,
  GameState,
  PlayerActionRecord,
  PlayerRecord,
  PlayerWithCards,
  TurnState,
} from "./repository";

type DbGameRow = {
  id: number;
  created_at: string;
  created_by: string | null;
  small_blind: number;
  big_blind: number;
  ante: number;
  starting_stack: number;
};
type DbPlayerRow = {
  id: number;
  game_id: number;
  name: string;
  seat: number;
  auth_subject: string | null;
  chips: number;
};
type DbCardsRow = { cards: string };

export class SqliteGameRepository implements GameRepository {
  constructor(private db: PokerDb) {}

  async initSchema(): Promise<void> {
    await this.db.initSchema();
  }

  async createGame(options: CreateGameOptions): Promise<GameRecord> {
    const createdAt = new Date().toISOString();
    const result = await this.db.run(
      "INSERT INTO games (created_at, created_by, small_blind, big_blind, ante, starting_stack) VALUES (?, ?, ?, ?, ?, ?)",
      [
        createdAt,
        options.createdBy ?? null,
        options.smallBlind,
        options.bigBlind,
        options.ante,
        options.startingStack,
      ]
    );
    const gameId = result.lastID;
    await this.db.run("INSERT INTO community (game_id, cards) VALUES (?, ?)", [
      gameId,
      JSON.stringify([]),
    ]);
    await this.db.run(
      "INSERT INTO game_state (game_id, stage, pot, current_bet, min_raise, last_aggressor_seat, last_winners) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [gameId, "waiting", 0, 0, 0, null, JSON.stringify([])]
    );
    return {
      id: gameId,
      createdAt,
      createdBy: options.createdBy ?? null,
      smallBlind: options.smallBlind,
      bigBlind: options.bigBlind,
      ante: options.ante,
      startingStack: options.startingStack,
    };
  }

  async listGames(): Promise<GameRecord[]> {
    const games = await this.db.all<DbGameRow>(
      "SELECT id, created_at, created_by, small_blind, big_blind, ante, starting_stack FROM games ORDER BY id DESC"
    );
    return games.map((game) => ({
      id: game.id,
      createdAt: game.created_at,
      createdBy: game.created_by ?? null,
      smallBlind: game.small_blind,
      bigBlind: game.big_blind,
      ante: game.ante,
      startingStack: game.starting_stack,
    }));
  }

  async getGame(gameId: number): Promise<GameRecord | null> {
    const row = await this.db.get<DbGameRow>(
      "SELECT id, created_at, created_by, small_blind, big_blind, ante, starting_stack FROM games WHERE id = ?",
      [gameId]
    );
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      createdAt: row.created_at,
      createdBy: row.created_by ?? null,
      smallBlind: row.small_blind,
      bigBlind: row.big_blind,
      ante: row.ante,
      startingStack: row.starting_stack,
    };
  }

  async getGameCreator(gameId: number): Promise<string | null> {
    const row = await this.db.get<{ created_by: string | null }>(
      "SELECT created_by FROM games WHERE id = ?",
      [gameId]
    );
    return row?.created_by ?? null;
  }

  async setGameCreator(gameId: number, createdBy: string): Promise<void> {
    await this.db.run("UPDATE games SET created_by = ? WHERE id = ?", [createdBy, gameId]);
  }

  async getPlayers(gameId: number): Promise<PlayerRecord[]> {
    const rows = await this.db.all<DbPlayerRow>(
      "SELECT id, game_id, name, seat, auth_subject, chips FROM players WHERE game_id = ? ORDER BY seat ASC",
      [gameId]
    );
    return rows.map((row) => ({
      id: row.id,
      gameId: row.game_id,
      name: row.name,
      seat: row.seat,
      authSubject: row.auth_subject ?? null,
      chips: row.chips,
    }));
  }

  async addPlayer(
    gameId: number,
    name: string,
    seat: number,
    chips: number,
    authSubject?: string | null
  ): Promise<number> {
    const result = await this.db.run(
      "INSERT INTO players (game_id, name, seat, auth_subject, chips) VALUES (?, ?, ?, ?, ?)",
      [gameId, name, seat, authSubject ?? null, chips]
    );
    return result.lastID;
  }

  async setPlayerChips(playerId: number, chips: number): Promise<void> {
    await this.db.run("UPDATE players SET chips = ? WHERE id = ?", [chips, playerId]);
  }

  async getPlayerByAuthSubject(gameId: number, authSubject: string): Promise<PlayerRecord | null> {
    const row = await this.db.get<DbPlayerRow>(
      "SELECT id, game_id, name, seat, auth_subject, chips FROM players WHERE game_id = ? AND auth_subject = ?",
      [gameId, authSubject]
    );
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      gameId: row.game_id,
      name: row.name,
      seat: row.seat,
      authSubject: row.auth_subject ?? null,
      chips: row.chips,
    };
  }

  async upsertPlayerHand(playerId: number, cards: string[]): Promise<void> {
    await this.db.run("INSERT OR REPLACE INTO hands (player_id, cards) VALUES (?, ?)", [
      playerId,
      JSON.stringify(cards),
    ]);
  }

  async clearHands(gameId: number): Promise<void> {
    await this.db.run("DELETE FROM hands WHERE player_id IN (SELECT id FROM players WHERE game_id = ?)", [
      gameId,
    ]);
  }

  async setDeck(gameId: number, cards: string[]): Promise<void> {
    await this.db.run("INSERT OR REPLACE INTO deck (game_id, cards) VALUES (?, ?)", [
      gameId,
      JSON.stringify(cards),
    ]);
  }

  async getDeck(gameId: number): Promise<string[] | null> {
    const row = await this.db.get<DbCardsRow>("SELECT cards FROM deck WHERE game_id = ?", [gameId]);
    return row ? this.parseCardArray(row.cards, "deck") : null;
  }

  async clearDeck(gameId: number): Promise<void> {
    await this.db.run("DELETE FROM deck WHERE game_id = ?", [gameId]);
  }

  async setCommunity(gameId: number, cards: string[]): Promise<void> {
    await this.db.run("INSERT OR REPLACE INTO community (game_id, cards) VALUES (?, ?)", [
      gameId,
      JSON.stringify(cards),
    ]);
  }

  async getCommunity(gameId: number): Promise<string[]> {
    const row = await this.db.get<DbCardsRow>("SELECT cards FROM community WHERE game_id = ?", [gameId]);
    return row ? this.parseCardArray(row.cards, "community") : [];
  }

  async getGameState(gameId: number): Promise<GameState> {
    const row = await this.db.get<{
      stage: GameStage;
      pot: number;
      current_bet: number;
      min_raise: number;
      last_aggressor_seat: number | null;
      last_winners: string;
    }>(
      "SELECT stage, pot, current_bet, min_raise, last_aggressor_seat, last_winners FROM game_state WHERE game_id = ?",
      [gameId]
    );
    if (!row) {
      const fallback: GameState = {
        stage: "waiting",
        pot: 0,
        currentBet: 0,
        minRaise: 0,
        lastAggressorSeat: null,
        lastWinners: [],
      };
      await this.setGameState(gameId, fallback);
      return fallback;
    }
    return {
      stage: row.stage,
      pot: row.pot ?? 0,
      currentBet: row.current_bet ?? 0,
      minRaise: row.min_raise ?? 0,
      lastAggressorSeat: row.last_aggressor_seat ?? null,
      lastWinners: this.parseNumberArray(row.last_winners ?? "[]", "last winners"),
    };
  }

  async setGameState(gameId: number, state: GameState): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO game_state (game_id, stage, pot, current_bet, min_raise, last_aggressor_seat, last_winners) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        gameId,
        state.stage,
        state.pot,
        state.currentBet,
        state.minRaise,
        state.lastAggressorSeat,
        JSON.stringify(state.lastWinners),
      ]
    );
  }

  async getTurnState(gameId: number): Promise<TurnState> {
    const row = await this.db.get<{
      current_seat: number | null;
      dealer_seat: number | null;
      small_blind_seat: number | null;
      big_blind_seat: number | null;
      hand_id: number | null;
    }>(
      "SELECT current_seat, dealer_seat, small_blind_seat, big_blind_seat, hand_id FROM turn_state WHERE game_id = ?",
      [gameId]
    );
    if (!row) {
      return {
        currentTurnSeat: null,
        dealerSeat: null,
        smallBlindSeat: null,
        bigBlindSeat: null,
        handId: 0,
      };
    }
    return {
      currentTurnSeat: row.current_seat ?? null,
      dealerSeat: row.dealer_seat ?? null,
      smallBlindSeat: row.small_blind_seat ?? null,
      bigBlindSeat: row.big_blind_seat ?? null,
      handId: row.hand_id ?? 0,
    };
  }

  async setTurnState(gameId: number, state: TurnState): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO turn_state (game_id, current_seat, dealer_seat, small_blind_seat, big_blind_seat, hand_id) VALUES (?, ?, ?, ?, ?, ?)",
      [
        gameId,
        state.currentTurnSeat,
        state.dealerSeat,
        state.smallBlindSeat,
        state.bigBlindSeat,
        state.handId,
      ]
    );
  }

  async recordPlayerAction(
    gameId: number,
    playerId: number,
    action: string,
    amount: number,
    stage: GameStage,
    handId: number
  ): Promise<void> {
    const createdAt = new Date().toISOString();
    await this.db.run(
      "INSERT INTO player_actions (game_id, player_id, action, amount, stage, hand_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [gameId, playerId, action, amount, stage, handId, createdAt]
    );
  }

  async listPlayerActions(gameId: number, handId: number): Promise<PlayerActionRecord[]> {
    const rows = await this.db.all<{
      player_id: number;
      action: string;
      amount: number;
      stage: GameStage;
      created_at: string;
    }>(
      "SELECT player_id, action, amount, stage, created_at FROM player_actions WHERE game_id = ? AND hand_id = ? ORDER BY created_at ASC, id ASC",
      [gameId, handId]
    );
    return rows.map((row) => ({
      playerId: row.player_id,
      action: row.action,
      amount: row.amount ?? 0,
      stage: row.stage,
      createdAt: row.created_at,
    }));
  }
  async getPlayersWithHands(gameId: number): Promise<PlayerWithCards[]> {
    const rows = await this.db.all<{
      id: number;
      name: string;
      seat: number;
      cards: string | null;
      chips: number;
    }>(
      `SELECT players.id, players.name, players.seat, players.chips, hands.cards
       FROM players
       LEFT JOIN hands ON hands.player_id = players.id
       WHERE players.game_id = ?
       ORDER BY players.seat ASC`,
      [gameId]
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      seat: row.seat,
      cards: row.cards,
      chips: row.chips,
    }));
  }

  private parseCardArray(raw: string, context: string): string[] {
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || !parsed.every((card) => typeof card === "string")) {
        throw new Error("Cards must be an array of strings.");
      }
      return parsed;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid card data.";
      throw new Error(`Failed to parse ${context}: ${message}`);
    }
  }

  private parseNumberArray(raw: string, context: string): number[] {
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || !parsed.every((value) => Number.isFinite(value))) {
        throw new Error("Values must be numbers.");
      }
      return parsed.map((value) => Number(value));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid data.";
      throw new Error(`Failed to parse ${context}: ${message}`);
    }
  }
}
