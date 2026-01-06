import { compareHands, evaluateBestHand } from "./hand-evaluator";
import type { GameRepository, GameStage, PlayerRecord, TurnState } from "./repository";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const SUITS = ["C", "D", "H", "S"];
const MAX_PLAYERS = 8;
const MIN_SEAT = 1;
const MAX_SEAT = 8;
const DEFAULT_SMALL_BLIND = 1;
const DEFAULT_BIG_BLIND = 2;
const DEFAULT_ANTE = 0;
const DEFAULT_STARTING_STACK = 1000;

type BettingAction = "fold" | "check" | "call" | "bet" | "raise";

export class PokerGameService {
  constructor(private repository: GameRepository) {}

  async createGame(createdBy?: string | null): Promise<number> {
    const game = await this.repository.createGame({
      createdBy: createdBy ?? null,
      smallBlind: DEFAULT_SMALL_BLIND,
      bigBlind: DEFAULT_BIG_BLIND,
      ante: DEFAULT_ANTE,
      startingStack: DEFAULT_STARTING_STACK,
    });
    return game.id;
  }

  async listGames(): Promise<
    Array<{
      id: number;
      createdAt: string;
      createdBy: string | null;
      smallBlind: number;
      bigBlind: number;
      ante: number;
      startingStack: number;
    }>
  > {
    return this.repository.listGames();
  }

  async addPlayer(
    gameId: number,
    name: string,
    seat?: number,
    authSubject?: string | null
  ): Promise<number> {
    const game = await this.repository.getGame(gameId);
    if (!game) {
      throw new Error(`Game ${gameId} not found.`);
    }

    if (authSubject) {
      const existingPlayer = await this.repository.getPlayerByAuthSubject(gameId, authSubject);
      if (existingPlayer) {
        return existingPlayer.id;
      }
    }

    const existing = await this.repository.getPlayers(gameId);
    if (existing.length >= MAX_PLAYERS) {
      throw new Error(`Game ${gameId} already has ${MAX_PLAYERS} players.`);
    }

    const seats = new Set(existing.map((row) => row.seat));
    const assignedSeat = seat ?? this.nextAvailableSeat(seats);
    if (assignedSeat < MIN_SEAT || assignedSeat > MAX_SEAT) {
      throw new Error(`Seat must be between ${MIN_SEAT} and ${MAX_SEAT}.`);
    }
    if (seats.has(assignedSeat)) {
      throw new Error(`Seat ${assignedSeat} is already taken.`);
    }

    return this.repository.addPlayer(
      gameId,
      name,
      assignedSeat,
      game.startingStack,
      authSubject ?? null
    );
  }

  async dealHands(gameId: number): Promise<Record<string, string[]>> {
    const gameState = await this.repository.getGameState(gameId);
    if (gameState.stage !== "waiting" && gameState.stage !== "showdown") {
      throw new Error(`Cannot deal new hands during ${gameState.stage} for game ${gameId}.`);
    }

    const game = await this.repository.getGame(gameId);
    if (!game) {
      throw new Error(`Game ${gameId} not found.`);
    }

    const players = await this.repository.getPlayers(gameId);
    this.ensurePlayersReady(gameId, players.length);
    const turnState = await this.repository.getTurnState(gameId);
    if (!turnState.dealerSeat) {
      throw new Error("Game has not started. Start the game first.");
    }

    const deck = this.shuffle(this.buildDeck());
    const hands: Record<string, string[]> = {};

    for (const player of players) {
      const cards = this.drawCards(deck, 2);
      if (cards.length !== 2) {
        throw new Error("Deck ran out of cards.");
      }
      hands[player.name] = cards;
      await this.repository.upsertPlayerHand(player.id, cards);
    }

    await this.repository.setDeck(gameId, deck);
    await this.repository.setCommunity(gameId, []);

    const handId = turnState.handId + 1;
    const nextState =
      gameState.stage === "waiting" && handId > 1
        ? this.computeNextTurnState(players, turnState)
        : turnState;

    await this.repository.setTurnState(gameId, {
      ...nextState,
      handId,
      currentTurnSeat: this.firstActionSeat("preflop", nextState, players),
    });

    await this.repository.setGameState(gameId, {
      stage: "preflop",
      pot: 0,
      currentBet: 0,
      minRaise: game.bigBlind,
      lastAggressorSeat: null,
      lastWinners: [],
    });

    await this.postForcedBets(gameId, players, nextState, game);

    return hands;
  }

  async dealFlop(gameId: number): Promise<string[]> {
    await this.ensureStage(gameId, "preflop", "flop");
    const { drawn, remaining } = await this.drawFromDeck(gameId, 3);
    await this.repository.setCommunity(gameId, drawn);
    await this.repository.setDeck(gameId, remaining);
    await this.resetTurnForStage(gameId, "flop");
    await this.resetBettingRound(gameId, "flop");
    return drawn;
  }

  async dealTurn(gameId: number): Promise<string[]> {
    await this.ensureStage(gameId, "flop", "turn");
    const community = await this.getCommunity(gameId);
    const { drawn, remaining } = await this.drawFromDeck(gameId, 1);
    const updated = [...community, ...drawn];
    await this.repository.setCommunity(gameId, updated);
    await this.repository.setDeck(gameId, remaining);
    await this.resetTurnForStage(gameId, "turn");
    await this.resetBettingRound(gameId, "turn");
    return updated;
  }

  async dealRiver(gameId: number): Promise<string[]> {
    await this.ensureStage(gameId, "turn", "river");
    const community = await this.getCommunity(gameId);
    const { drawn, remaining } = await this.drawFromDeck(gameId, 1);
    const updated = [...community, ...drawn];
    await this.repository.setCommunity(gameId, updated);
    await this.repository.setDeck(gameId, remaining);
    await this.resetTurnForStage(gameId, "river");
    await this.resetBettingRound(gameId, "river");
    return updated;
  }

  async showDown(gameId: number): Promise<void> {
    await this.ensureStage(gameId, "river", "showdown");
    await this.resolveShowdown(gameId);
  }

  async resetHand(gameId: number): Promise<void> {
    await this.repository.clearHands(gameId);
    await this.repository.setCommunity(gameId, []);
    await this.repository.clearDeck(gameId);
    const turnState = await this.repository.getTurnState(gameId);
    await this.repository.setTurnState(gameId, {
      currentTurnSeat: null,
      dealerSeat: turnState.dealerSeat,
      smallBlindSeat: turnState.smallBlindSeat,
      bigBlindSeat: turnState.bigBlindSeat,
      handId: turnState.handId,
    });
    const gameState = await this.repository.getGameState(gameId);
    await this.repository.setGameState(gameId, {
      ...gameState,
      stage: "waiting",
      pot: 0,
      currentBet: 0,
      minRaise: 0,
      lastAggressorSeat: null,
      lastWinners: [],
    });
  }

  async showGame(gameId: number): Promise<{
    players: Array<{
      id: number;
      name: string;
      seat: number;
      cards: string[] | null;
      chips: number;
      currentBet: number;
      status: "active" | "folded";
    }>;
    deckCount: number;
    community: string[];
    stage: GameStage;
    currentTurnSeat: number | null;
    dealerSeat: number | null;
    smallBlindSeat: number | null;
    bigBlindSeat: number | null;
    pot: number;
    currentBet: number;
    minRaise: number;
    lastAggressorSeat: number | null;
    lastWinners: number[];
    handId: number;
  }> {
    const players = await this.repository.getPlayersWithHands(gameId);
    const deck = await this.repository.getDeck(gameId);
    const community = await this.repository.getCommunity(gameId);
    const gameState = await this.repository.getGameState(gameId);
    const turnState = await this.repository.getTurnState(gameId);
    const foldedPlayers = await this.getFoldedPlayerIds(gameId, turnState.handId);
    const contributions = await this.getStageContributions(
      gameId,
      turnState.handId,
      gameState.stage
    );

    return {
      players: players.map((player) => ({
        id: player.id,
        name: player.name,
        seat: player.seat,
        cards: player.cards ? this.parseCardArray(player.cards, "player hand") : null,
        chips: player.chips,
        currentBet: contributions.get(player.id) ?? 0,
        status: foldedPlayers.has(player.id) ? "folded" : "active",
      })),
      deckCount: deck ? deck.length : 0,
      community,
      stage: gameState.stage,
      currentTurnSeat: turnState.currentTurnSeat,
      dealerSeat: turnState.dealerSeat,
      smallBlindSeat: turnState.smallBlindSeat,
      bigBlindSeat: turnState.bigBlindSeat,
      pot: gameState.pot,
      currentBet: gameState.currentBet,
      minRaise: gameState.minRaise,
      lastAggressorSeat: gameState.lastAggressorSeat,
      lastWinners: gameState.lastWinners,
      handId: turnState.handId,
    };
  }

  async getNextDealerSeat(gameId: number): Promise<number | null> {
    const players = await this.repository.getPlayers(gameId);
    if (players.length === 0) {
      return null;
    }
    const nextState = this.computeNextTurnState(players, await this.repository.getTurnState(gameId));
    return nextState.dealerSeat;
  }

  async startGame(gameId: number): Promise<TurnState> {
    const stage = await this.getStage(gameId);
    if (stage !== "waiting" && stage !== "showdown") {
      throw new Error(`Cannot start game during ${stage} for game ${gameId}.`);
    }
    const players = await this.repository.getPlayers(gameId);
    this.ensurePlayersReady(gameId, players.length);
    const nextState = this.computeNextTurnState(players, await this.repository.getTurnState(gameId));
    await this.repository.setTurnState(gameId, nextState);
    const game = await this.repository.getGame(gameId);
    if (!game) {
      throw new Error(`Game ${gameId} not found.`);
    }
    await this.repository.setGameState(gameId, {
      stage: "waiting",
      pot: 0,
      currentBet: 0,
      minRaise: game.bigBlind,
      lastAggressorSeat: null,
      lastWinners: [],
    });
    return nextState;
  }

  async recordPlayerAction(
    gameId: number,
    playerId: number,
    action: BettingAction,
    amount?: number
  ): Promise<void> {
    const players = await this.repository.getPlayers(gameId);
    const player = players.find((entry) => entry.id === playerId);
    if (!player) {
      throw new Error(`Player ${playerId} not found in game ${gameId}.`);
    }

    const turnState = await this.repository.getTurnState(gameId);
    const currentSeat = turnState.currentTurnSeat;
    if (currentSeat === null) {
      throw new Error(`No active turn for game ${gameId}.`);
    }
    if (player.seat !== currentSeat) {
      throw new Error(`It is not seat ${player.seat}'s turn.`);
    }

    const gameState = await this.repository.getGameState(gameId);
    if (gameState.stage === "waiting" || gameState.stage === "showdown") {
      throw new Error(`Cannot act during ${gameState.stage} for game ${gameId}.`);
    }
    const game = await this.repository.getGame(gameId);
    if (!game) {
      throw new Error(`Game ${gameId} not found.`);
    }

    const stage = gameState.stage;
    const playerContribution = await this.getPlayerStageContribution(
      gameId,
      turnState.handId,
      stage,
      playerId
    );
    const activeSeats = await this.getActiveSeats(gameId, turnState.handId, players);
    const validActions: BettingAction[] = ["fold", "check", "call", "bet", "raise"];
    if (!validActions.includes(action)) {
      throw new Error(`Unsupported action: ${action}`);
    }

    let pot = gameState.pot;
    let currentBet = gameState.currentBet;
    let minRaise = gameState.minRaise || game.bigBlind;
    let lastAggressorSeat = gameState.lastAggressorSeat;
    let actionAmount = 0;

    if (action === "fold") {
      actionAmount = 0;
    } else if (action === "check") {
      if (currentBet !== playerContribution) {
        throw new Error("Cannot check when a bet is outstanding.");
      }
    } else if (action === "call") {
      const callAmount = currentBet - playerContribution;
      if (callAmount < 0) {
        throw new Error("Call amount cannot be negative.");
      }
      if (amount !== undefined && amount !== callAmount) {
        throw new Error("Call amount does not match the required bet.");
      }
      actionAmount = callAmount;
    } else if (action === "bet") {
      if (currentBet > 0) {
        throw new Error("Cannot bet after a bet has already been made.");
      }
      if (amount === undefined || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("Bet amount must be a positive number.");
      }
      if (amount < minRaise) {
        throw new Error(`Bet must be at least ${minRaise}.`);
      }
      actionAmount = amount;
      currentBet = amount;
      minRaise = amount;
      lastAggressorSeat = player.seat;
    } else if (action === "raise") {
      if (currentBet <= 0) {
        throw new Error("Cannot raise when there is no bet.");
      }
      if (amount === undefined || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("Raise amount must be a positive number.");
      }
      if (amount < currentBet + minRaise) {
        throw new Error(`Raise must be at least ${currentBet + minRaise}.`);
      }
      actionAmount = amount - playerContribution;
      if (actionAmount <= 0) {
        throw new Error("Raise amount must exceed the current bet.");
      }
      minRaise = amount - currentBet;
      currentBet = amount;
      lastAggressorSeat = player.seat;
    }

    if (actionAmount > 0) {
      if (player.chips < actionAmount) {
        throw new Error("Insufficient chips for this action.");
      }
      await this.repository.setPlayerChips(player.id, player.chips - actionAmount);
      pot += actionAmount;
    }

    await this.repository.recordPlayerAction(
      gameId,
      playerId,
      action,
      actionAmount,
      stage,
      turnState.handId
    );

    await this.repository.setGameState(gameId, {
      ...gameState,
      pot,
      currentBet,
      minRaise,
      lastAggressorSeat,
    });

    const updatedActiveSeats = await this.getActiveSeats(gameId, turnState.handId, players);
    const nextSeat = this.nextTurnSeat(updatedActiveSeats, currentSeat);
    const nextTurnState = { ...turnState, currentTurnSeat: nextSeat };
    await this.repository.setTurnState(gameId, nextTurnState);

    if (updatedActiveSeats.length <= 1) {
      await this.resolveShowdown(gameId);
      return;
    }

    const roundComplete = await this.isBettingRoundComplete(
      gameId,
      turnState.handId,
      stage,
      updatedActiveSeats,
      nextTurnState
    );
    if (roundComplete) {
      await this.advanceStageAfterBetting(gameId, stage);
    }
  }

  private async drawFromDeck(gameId: number, count: number): Promise<{ drawn: string[]; remaining: string[] }> {
    const deck = await this.repository.getDeck(gameId);
    if (!deck) {
      throw new Error(`No deck found for game ${gameId}. Deal hands first.`);
    }
    const drawn = this.drawCards(deck, count);
    if (drawn.length !== count) {
      throw new Error("Deck ran out of cards.");
    }
    return { drawn, remaining: deck };
  }

  private async getCommunity(gameId: number): Promise<string[]> {
    return this.repository.getCommunity(gameId);
  }

  private async getStage(gameId: number): Promise<GameStage> {
    const state = await this.repository.getGameState(gameId);
    return state.stage;
  }

  private async setStage(gameId: number, stage: GameStage): Promise<void> {
    const state = await this.repository.getGameState(gameId);
    await this.repository.setGameState(gameId, { ...state, stage });
  }

  private buildDeck(): string[] {
    const deck: string[] = [];
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push(`${rank}${suit}`);
      }
    }
    return deck;
  }

  private shuffle(cards: string[]): string[] {
    for (let i = cards.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }

  private nextAvailableSeat(seats: Set<number>): number {
    for (let seat = MIN_SEAT; seat <= MAX_SEAT; seat += 1) {
      if (!seats.has(seat)) {
        return seat;
      }
    }
    return MIN_SEAT;
  }

  private ensurePlayersReady(gameId: number, count: number): void {
    if (count === 0) {
      throw new Error(`No players found for game ${gameId}.`);
    }
    if (count > MAX_PLAYERS) {
      throw new Error(`Game ${gameId} has more than ${MAX_PLAYERS} players.`);
    }
  }

  private async ensureStage(gameId: number, expected: GameStage, action: GameStage): Promise<void> {
    const stage = await this.getStage(gameId);
    if (stage !== expected) {
      throw new Error(`Cannot deal ${action} during ${stage} for game ${gameId}.`);
    }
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

  private drawCards(deck: string[], count: number): string[] {
    const drawn: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const card = deck.pop();
      if (!card) {
        break;
      }
      drawn.push(card);
    }
    return drawn;
  }

  private nextTurnSeat(seats: number[], currentSeat: number): number | null {
    const index = seats.findIndex((seat) => seat === currentSeat);
    if (index === -1) {
      return seats[0] ?? null;
    }
    const nextIndex = (index + 1) % seats.length;
    return seats[nextIndex] ?? null;
  }

  private computeNextTurnState(players: PlayerRecord[], previous: TurnState): TurnState {
    const seats = players.map((player) => player.seat).sort((a, b) => a - b);
    const dealerSeat =
      previous.dealerSeat === null
        ? this.randomSeat(seats)
        : this.nextSeat(seats, previous.dealerSeat);
    if (!dealerSeat) {
      return {
        currentTurnSeat: null,
        dealerSeat: null,
        smallBlindSeat: null,
        bigBlindSeat: null,
        handId: previous.handId,
      };
    }

    const smallBlindSeat = seats.length === 2 ? dealerSeat : this.nextSeat(seats, dealerSeat);
    const bigBlindSeat = this.nextSeat(seats, smallBlindSeat);
    const currentTurnSeat = this.nextSeat(seats, bigBlindSeat);

    return {
      currentTurnSeat,
      dealerSeat,
      smallBlindSeat,
      bigBlindSeat,
      handId: previous.handId,
    };
  }

  private nextSeat(seats: number[], current: number | null): number | null {
    if (seats.length === 0) {
      return null;
    }
    if (current === null) {
      return seats[0];
    }
    const index = seats.findIndex((seat) => seat === current);
    if (index === -1) {
      return seats[0];
    }
    return seats[(index + 1) % seats.length] ?? null;
  }

  private randomSeat(seats: number[]): number | null {
    if (seats.length === 0) {
      return null;
    }
    const index = Math.floor(Math.random() * seats.length);
    return seats[index] ?? null;
  }

  private async getActiveSeats(
    gameId: number,
    handId: number,
    players: PlayerRecord[]
  ): Promise<number[]> {
    const foldedPlayers = await this.getFoldedPlayerIds(gameId, handId);
    return players
      .filter((player) => !foldedPlayers.has(player.id))
      .map((player) => player.seat)
      .sort((a, b) => a - b);
  }

  private async isBettingRoundComplete(
    gameId: number,
    handId: number,
    stage: GameStage,
    activeSeats: number[],
    turnState: TurnState
  ): Promise<boolean> {
    if (activeSeats.length <= 1) {
      return true;
    }
    const gameState = await this.repository.getGameState(gameId);
    const contributions = await this.getStageContributions(gameId, handId, stage);
    const players = await this.repository.getPlayers(gameId);
    const seatByPlayer = new Map(players.map((entry) => [entry.id, entry.seat]));
    const contributionBySeat = new Map<number, number>();
    for (const [playerId, amount] of contributions.entries()) {
      const seat = seatByPlayer.get(playerId);
      if (seat !== undefined) {
        contributionBySeat.set(seat, amount);
      }
    }
    const allMatched = activeSeats.every(
      (seat) => (contributionBySeat.get(seat) ?? 0) === gameState.currentBet
    );
    if (!allMatched) {
      return false;
    }
    const firstSeat = this.firstActionSeat(stage, turnState, players, activeSeats);
    const actedSeats = await this.getSeatsActedThisStage(gameId, handId, stage, seatByPlayer);
    const everyoneActed = activeSeats.every((seat) => actedSeats.has(seat));

    if (gameState.lastAggressorSeat === null) {
      return everyoneActed && (turnState.currentTurnSeat === firstSeat || firstSeat === null);
    }

    return turnState.currentTurnSeat === gameState.lastAggressorSeat;
  }

  private async advanceStageAfterBetting(gameId: number, stage: GameStage): Promise<void> {
    if (stage === "preflop") {
      await this.dealFlop(gameId);
      return;
    }
    if (stage === "flop") {
      await this.dealTurn(gameId);
      return;
    }
    if (stage === "turn") {
      await this.dealRiver(gameId);
      return;
    }
    if (stage === "river") {
      await this.resolveShowdown(gameId);
      return;
    }
  }

  private async resetTurnForStage(gameId: number, stage: GameStage): Promise<void> {
    const turnState = await this.repository.getTurnState(gameId);
    const players = await this.repository.getPlayers(gameId);
    const activeSeats = await this.getActiveSeats(gameId, turnState.handId, players);
    const currentTurnSeat =
      stage === "showdown" ? null : this.firstActionSeat(stage, turnState, players, activeSeats);
    await this.repository.setTurnState(gameId, { ...turnState, currentTurnSeat });
  }

  private firstActionSeat(
    stage: GameStage,
    turnState: TurnState,
    players: PlayerRecord[],
    activeSeats?: number[]
  ): number | null {
    const seats =
      activeSeats ??
      players.map((player) => player.seat).sort((a, b) => a - b);
    if (seats.length === 0) {
      return null;
    }
    if (stage === "preflop") {
      return this.nextSeat(seats, turnState.bigBlindSeat);
    }
    return this.nextSeat(seats, turnState.dealerSeat);
  }

  private async getFoldedPlayerIds(gameId: number, handId: number): Promise<Set<number>> {
    const actions = await this.repository.listPlayerActions(gameId, handId);
    const latestByPlayer = new Map<number, string>();
    for (const action of actions) {
      latestByPlayer.set(action.playerId, action.action);
    }
    const folded = new Set<number>();
    for (const [playerId, action] of latestByPlayer.entries()) {
      if (action === "fold") {
        folded.add(playerId);
      }
    }
    return folded;
  }

  private async getStageContributions(
    gameId: number,
    handId: number,
    stage: GameStage
  ): Promise<Map<number, number>> {
    const actions = await this.repository.listPlayerActions(gameId, handId);
    const totals = new Map<number, number>();
    for (const action of actions) {
      if (action.stage !== stage) {
        continue;
      }
      totals.set(action.playerId, (totals.get(action.playerId) ?? 0) + action.amount);
    }
    return totals;
  }

  private async getPlayerStageContribution(
    gameId: number,
    handId: number,
    stage: GameStage,
    playerId: number
  ): Promise<number> {
    const totals = await this.getStageContributions(gameId, handId, stage);
    return totals.get(playerId) ?? 0;
  }

  private async getSeatsActedThisStage(
    gameId: number,
    handId: number,
    stage: GameStage,
    seatByPlayer: Map<number, number>
  ): Promise<Set<number>> {
    const actions = await this.repository.listPlayerActions(gameId, handId);
    const seats = new Set<number>();
    const ignored = new Set(["ante", "small_blind", "big_blind"]);
    for (const action of actions) {
      if (action.stage !== stage) {
        continue;
      }
      if (ignored.has(action.action)) {
        continue;
      }
      const seat = seatByPlayer.get(action.playerId);
      if (seat !== undefined) {
        seats.add(seat);
      }
    }
    return seats;
  }

  private async resetBettingRound(gameId: number, stage: GameStage): Promise<void> {
    const game = await this.repository.getGame(gameId);
    if (!game) {
      throw new Error(`Game ${gameId} not found.`);
    }
    const state = await this.repository.getGameState(gameId);
    await this.repository.setGameState(gameId, {
      ...state,
      stage,
      currentBet: 0,
      minRaise: game.bigBlind,
      lastAggressorSeat: null,
    });
  }

  private async postForcedBets(
    gameId: number,
    players: PlayerRecord[],
    turnState: TurnState,
    game: { smallBlind: number; bigBlind: number; ante: number }
  ): Promise<void> {
    const state = await this.repository.getGameState(gameId);
    let pot = state.pot;
    const chipsByPlayer = new Map(players.map((player) => [player.id, player.chips]));

    if (game.ante > 0) {
      for (const player of players) {
        const chips = chipsByPlayer.get(player.id) ?? 0;
        if (chips < game.ante) {
          throw new Error("Insufficient chips to post ante.");
        }
        const remaining = chips - game.ante;
        chipsByPlayer.set(player.id, remaining);
        await this.repository.setPlayerChips(player.id, remaining);
        await this.repository.recordPlayerAction(
          gameId,
          player.id,
          "ante",
          game.ante,
          "preflop",
          turnState.handId
        );
        pot += game.ante;
      }
    }

    const seatToPlayer = new Map(players.map((player) => [player.seat, player]));
    const smallBlindPlayer = turnState.smallBlindSeat
      ? seatToPlayer.get(turnState.smallBlindSeat)
      : null;
    const bigBlindPlayer = turnState.bigBlindSeat
      ? seatToPlayer.get(turnState.bigBlindSeat)
      : null;

    if (smallBlindPlayer && game.smallBlind > 0) {
      const chips = chipsByPlayer.get(smallBlindPlayer.id) ?? 0;
      if (chips < game.smallBlind) {
        throw new Error("Insufficient chips to post small blind.");
      }
      const remaining = chips - game.smallBlind;
      chipsByPlayer.set(smallBlindPlayer.id, remaining);
      await this.repository.setPlayerChips(smallBlindPlayer.id, remaining);
      await this.repository.recordPlayerAction(
        gameId,
        smallBlindPlayer.id,
        "small_blind",
        game.smallBlind,
        "preflop",
        turnState.handId
      );
      pot += game.smallBlind;
    }

    if (bigBlindPlayer && game.bigBlind > 0) {
      const chips = chipsByPlayer.get(bigBlindPlayer.id) ?? 0;
      if (chips < game.bigBlind) {
        throw new Error("Insufficient chips to post big blind.");
      }
      const remaining = chips - game.bigBlind;
      chipsByPlayer.set(bigBlindPlayer.id, remaining);
      await this.repository.setPlayerChips(bigBlindPlayer.id, remaining);
      await this.repository.recordPlayerAction(
        gameId,
        bigBlindPlayer.id,
        "big_blind",
        game.bigBlind,
        "preflop",
        turnState.handId
      );
      pot += game.bigBlind;
    }

    await this.repository.setGameState(gameId, {
      ...state,
      pot,
      currentBet: game.bigBlind,
      minRaise: game.bigBlind,
      lastAggressorSeat: null,
    });
  }

  private async resolveShowdown(gameId: number): Promise<void> {
    const gameState = await this.repository.getGameState(gameId);
    const turnState = await this.repository.getTurnState(gameId);
    const players = await this.repository.getPlayersWithHands(gameId);
    const community = await this.repository.getCommunity(gameId);
    const folded = await this.getFoldedPlayerIds(gameId, turnState.handId);
    const activePlayers = players.filter((player) => !folded.has(player.id));

    if (activePlayers.length === 0) {
      await this.repository.setGameState(gameId, { ...gameState, stage: "showdown" });
      return;
    }

    let winners: number[] = [];
    if (activePlayers.length === 1) {
      winners = [activePlayers[0].id];
    } else {
      const evaluated = activePlayers.map((player) => {
        const cards = player.cards ? this.parseCardArray(player.cards, "player hand") : [];
        const hand = evaluateBestHand([...cards, ...community]);
        return { playerId: player.id, hand };
      });
      evaluated.sort((a, b) => compareHands(b.hand, a.hand));
      const best = evaluated[0];
      winners = evaluated
        .filter((entry) => compareHands(entry.hand, best.hand) === 0)
        .map((entry) => entry.playerId);
    }

    if (winners.length > 0 && gameState.pot > 0) {
      const share = Math.floor(gameState.pot / winners.length);
      let remainder = gameState.pot - share * winners.length;
      for (const winnerId of winners) {
        const player = players.find((entry) => entry.id === winnerId);
        if (!player) {
          continue;
        }
        const bonus = remainder > 0 ? 1 : 0;
        remainder -= bonus;
        await this.repository.setPlayerChips(player.id, player.chips + share + bonus);
      }
    }

    await this.repository.setGameState(gameId, {
      ...gameState,
      stage: "showdown",
      pot: 0,
      currentBet: 0,
      minRaise: 0,
      lastAggressorSeat: null,
      lastWinners: winners,
    });

    await this.resetTurnForStage(gameId, "showdown");
  }
}
