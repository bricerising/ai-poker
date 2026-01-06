export interface GameRecord {
  id: number;
  createdAt: string;
  createdBy: string | null;
}

export interface PlayerRecord {
  id: number;
  gameId: number;
  name: string;
  seat: number;
  authSubject: string | null;
}

export interface PlayerWithCards {
  id: number;
  name: string;
  seat: number;
  cards: string | null;
}

export type GameStage = "waiting" | "preflop" | "flop" | "turn" | "river" | "showdown";

export interface TurnState {
  currentTurnSeat: number | null;
  dealerSeat: number | null;
  smallBlindSeat: number | null;
  bigBlindSeat: number | null;
  handId: number;
}

export interface GameRepository {
  initSchema(): Promise<void>;
  createGame(createdBy?: string | null): Promise<GameRecord>;
  getGameCreator(gameId: number): Promise<string | null>;
  setGameCreator(gameId: number, createdBy: string): Promise<void>;
  listGames(): Promise<GameRecord[]>;
  getPlayers(gameId: number): Promise<PlayerRecord[]>;
  addPlayer(gameId: number, name: string, seat: number, authSubject?: string | null): Promise<number>;
  getPlayerByAuthSubject(gameId: number, authSubject: string): Promise<PlayerRecord | null>;
  upsertPlayerHand(playerId: number, cards: string[]): Promise<void>;
  clearHands(gameId: number): Promise<void>;
  setDeck(gameId: number, cards: string[]): Promise<void>;
  getDeck(gameId: number): Promise<string[] | null>;
  clearDeck(gameId: number): Promise<void>;
  setCommunity(gameId: number, cards: string[]): Promise<void>;
  getCommunity(gameId: number): Promise<string[]>;
  getStage(gameId: number): Promise<GameStage>;
  setStage(gameId: number, stage: GameStage): Promise<void>;
  getTurnState(gameId: number): Promise<TurnState>;
  setTurnState(gameId: number, state: TurnState): Promise<void>;
  recordPlayerAction(
    gameId: number,
    playerId: number,
    action: string,
    stage: GameStage,
    handId: number
  ): Promise<void>;
  listPlayerActions(
    gameId: number,
    handId: number
  ): Promise<Array<{ playerId: number; action: string; stage: GameStage; createdAt: string }>>;
  getPlayersWithHands(gameId: number): Promise<PlayerWithCards[]>;
}
