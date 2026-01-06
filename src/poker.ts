import type { GameRepository, GameStage, PlayerRecord, TurnState } from "./repository";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const SUITS = ["C", "D", "H", "S"];
const MAX_PLAYERS = 8;
const MIN_SEAT = 1;
const MAX_SEAT = 8;

export class PokerGameService {
  constructor(private repository: GameRepository) {}

  async createGame(createdBy?: string | null): Promise<number> {
    const game = await this.repository.createGame(createdBy ?? null);
    return game.id;
  }

  async listGames(): Promise<Array<{ id: number; createdAt: string }>> {
    return this.repository.listGames();
  }

  async addPlayer(
    gameId: number,
    name: string,
    seat?: number,
    authSubject?: string | null
  ): Promise<number> {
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

    if (authSubject) {
      const existingPlayer = await this.repository.getPlayerByAuthSubject(gameId, authSubject);
      if (existingPlayer) {
        return existingPlayer.id;
      }
    }

    return this.repository.addPlayer(gameId, name, assignedSeat, authSubject ?? null);
  }

  async dealHands(gameId: number): Promise<Record<string, string[]>> {
    const stage = await this.getStage(gameId);
    if (stage !== "waiting" && stage !== "showdown") {
      throw new Error(`Cannot deal new hands during ${stage} for game ${gameId}.`);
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
      stage === "waiting" && handId > 1
        ? this.computeNextTurnState(players, turnState)
        : turnState;
    await this.repository.setTurnState(gameId, {
      ...nextState,
      handId,
      currentTurnSeat: this.firstActionSeat("preflop", nextState, players),
    });
    await this.setStage(gameId, "preflop");

    return hands;
  }

  async dealFlop(gameId: number): Promise<string[]> {
    await this.ensureStage(gameId, "preflop", "flop");
    const { drawn, remaining } = await this.drawFromDeck(gameId, 3);
    await this.repository.setCommunity(gameId, drawn);
    await this.repository.setDeck(gameId, remaining);
    await this.resetTurnForStage(gameId, "flop");
    await this.setStage(gameId, "flop");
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
    await this.setStage(gameId, "turn");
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
    await this.setStage(gameId, "river");
    return updated;
  }

  async showDown(gameId: number): Promise<void> {
    await this.ensureStage(gameId, "river", "showdown");
    await this.resetTurnForStage(gameId, "showdown");
    await this.setStage(gameId, "showdown");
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
    await this.setStage(gameId, "waiting");
  }

  async showGame(gameId: number): Promise<{
    players: Array<{ id: number; name: string; seat: number; cards: string[] | null }>;
    deckCount: number;
    community: string[];
    stage: GameStage;
    currentTurnSeat: number | null;
    dealerSeat: number | null;
    smallBlindSeat: number | null;
    bigBlindSeat: number | null;
  }> {
    const players = await this.repository.getPlayersWithHands(gameId);
    const deck = await this.repository.getDeck(gameId);
    const community = await this.repository.getCommunity(gameId);
    const stage = await this.getStage(gameId);
    const turnState = await this.repository.getTurnState(gameId);

    return {
      players: players.map((player) => ({
        id: player.id,
        name: player.name,
        seat: player.seat,
        cards: player.cards ? this.parseCardArray(player.cards, "player hand") : null,
      })),
      deckCount: deck ? deck.length : 0,
      community,
      stage,
      currentTurnSeat: turnState.currentTurnSeat,
      dealerSeat: turnState.dealerSeat,
      smallBlindSeat: turnState.smallBlindSeat,
      bigBlindSeat: turnState.bigBlindSeat,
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
    await this.setStage(gameId, "waiting");
    return nextState;
  }

  async recordPlayerAction(gameId: number, playerId: number, action: string): Promise<void> {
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
    const stage = await this.getStage(gameId);
    await this.repository.recordPlayerAction(gameId, playerId, action, stage, turnState.handId);
    const activeSeats = await this.getActiveSeats(gameId, turnState.handId, players);
    const nextSeat = this.nextTurnSeat(activeSeats, currentSeat);
    await this.repository.setTurnState(gameId, {
      ...turnState,
      currentTurnSeat: nextSeat,
    });

    if (activeSeats.length <= 1) {
      await this.showDown(gameId);
      return;
    }

    const roundComplete = await this.isBettingRoundComplete(
      gameId,
      turnState.handId,
      stage,
      activeSeats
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
    return this.repository.getStage(gameId);
  }

  private async setStage(gameId: number, stage: GameStage): Promise<void> {
    await this.repository.setStage(gameId, stage);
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
    const actions = await this.repository.listPlayerActions(gameId, handId);
    const latestByPlayer = new Map<number, string>();
    for (const action of actions) {
      latestByPlayer.set(action.playerId, action.action);
    }
    return players
      .filter((player) => latestByPlayer.get(player.id) !== "fold")
      .map((player) => player.seat)
      .sort((a, b) => a - b);
  }

  private async isBettingRoundComplete(
    gameId: number,
    handId: number,
    stage: GameStage,
    activeSeats: number[]
  ): Promise<boolean> {
    if (activeSeats.length <= 1) {
      return true;
    }
    const actions = await this.repository.listPlayerActions(gameId, handId);
    const players = await this.repository.getPlayers(gameId);
    const playerById = new Map(players.map((entry) => [entry.id, entry]));
    const latestBySeat = new Map<number, string>();
    for (const action of actions) {
      if (action.stage !== stage) {
        continue;
      }
      const player = playerById.get(action.playerId);
      if (player) {
        latestBySeat.set(player.seat, action.action);
      }
    }
    return activeSeats.every((seat) => {
      const lastAction = latestBySeat.get(seat);
      return lastAction === "check" || lastAction === "call" || lastAction === "fold";
    });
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
      await this.showDown(gameId);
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
}
