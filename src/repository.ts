export interface GameRecord {
  id: number;
  createdAt: string;
  createdBy: string | null;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  startingStack: number;
}

export interface PlayerRecord {
  id: number;
  gameId: number;
  name: string;
  seat: number;
  authSubject: string | null;
  chips: number;
}

export interface PlayerWithCards {
  id: number;
  name: string;
  seat: number;
  cards: string | null;
  chips: number;
}

export type GameStage = "waiting" | "preflop" | "flop" | "turn" | "river" | "showdown";

export interface TurnState {
  currentTurnSeat: number | null;
  dealerSeat: number | null;
  smallBlindSeat: number | null;
  bigBlindSeat: number | null;
  handId: number;
}

export interface GameState {
  stage: GameStage;
  pot: number;
  currentBet: number;
  minRaise: number;
  lastAggressorSeat: number | null;
  lastWinners: number[];
}

export interface CreateGameOptions {
  createdBy?: string | null;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  startingStack: number;
}

export interface PlayerActionRecord {
  playerId: number;
  action: string;
  amount: number;
  stage: GameStage;
  createdAt: string;
}

export interface GameRepository {
  initSchema(): Promise<void>;
  createGame(options: CreateGameOptions): Promise<GameRecord>;
  getGame(gameId: number): Promise<GameRecord | null>;
  getGameCreator(gameId: number): Promise<string | null>;
  setGameCreator(gameId: number, createdBy: string): Promise<void>;
  listGames(): Promise<GameRecord[]>;
  getPlayers(gameId: number): Promise<PlayerRecord[]>;
  addPlayer(
    gameId: number,
    name: string,
    seat: number,
    chips: number,
    authSubject?: string | null
  ): Promise<number>;
  setPlayerChips(playerId: number, chips: number): Promise<void>;
  getPlayerByAuthSubject(gameId: number, authSubject: string): Promise<PlayerRecord | null>;
  upsertPlayerHand(playerId: number, cards: string[]): Promise<void>;
  clearHands(gameId: number): Promise<void>;
  setDeck(gameId: number, cards: string[]): Promise<void>;
  getDeck(gameId: number): Promise<string[] | null>;
  clearDeck(gameId: number): Promise<void>;
  setCommunity(gameId: number, cards: string[]): Promise<void>;
  getCommunity(gameId: number): Promise<string[]>;
  getGameState(gameId: number): Promise<GameState>;
  setGameState(gameId: number, state: GameState): Promise<void>;
  getTurnState(gameId: number): Promise<TurnState>;
  setTurnState(gameId: number, state: TurnState): Promise<void>;
  recordPlayerAction(
    gameId: number,
    playerId: number,
    action: string,
    amount: number,
    stage: GameStage,
    handId: number
  ): Promise<void>;
  listPlayerActions(gameId: number, handId: number): Promise<PlayerActionRecord[]>;
  getPlayersWithHands(gameId: number): Promise<PlayerWithCards[]>;
}
