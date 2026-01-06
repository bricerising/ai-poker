import path from "node:path";
import { PokerDb } from "./db";
import { PokerGameService } from "./poker";
import { SqliteGameRepository } from "./sqlite-repository";

const [, , command, ...args] = process.argv;

const dbPath = path.resolve(process.cwd(), "poker.sqlite");
const db = new PokerDb(dbPath);
const repository = new SqliteGameRepository(db);
const service = new PokerGameService(repository);

async function main() {
  if (!command) {
    printHelp();
    return;
  }

  await repository.initSchema();

  switch (command) {
    case "init":
      await initDatabase();
      return;
    case "create-game":
      await createGame();
      return;
    case "add-player":
      await addPlayer(args);
      return;
    case "deal":
      await dealStage("deal", (gameId) => service.dealHands(gameId));
      return;
    case "flop":
      await dealStage("flop", (gameId) => service.dealFlop(gameId));
      return;
    case "turn":
      await dealStage("turn", (gameId) => service.dealTurn(gameId));
      return;
    case "river":
      await dealStage("river", (gameId) => service.dealRiver(gameId));
      return;
    case "showdown":
      await advanceStage("showdown", (gameId) => service.showDown(gameId));
      return;
    case "reset":
      await advanceStage("reset", (gameId) => service.resetHand(gameId));
      return;
    case "show":
      await showGame(args);
      return;
    default:
      printHelp();
  }
}

async function initDatabase(): Promise<void> {
  console.log(`Database initialized at ${dbPath}`);
}

async function createGame(): Promise<void> {
  const gameId = await service.createGame();
  console.log(`Created game ${gameId}`);
}

async function addPlayer(argv: string[]): Promise<void> {
  const [gameIdRaw, name, seatRaw] = argv;
  if (!gameIdRaw || !name) {
    throw usageError("add-player <gameId> <name> [seat]");
  }
  const gameId = parseNumberArg(gameIdRaw, "gameId");
  const seat = seatRaw ? parseNumberArg(seatRaw, "seat") : undefined;
  const playerId = await service.addPlayer(gameId, name, seat);
  console.log(`Added player ${name} (id ${playerId}) to game ${gameId}`);
}

async function dealStage(
  commandName: string,
  action: (gameId: number) => Promise<unknown>
): Promise<void> {
  const gameId = getRequiredGameId(commandName);
  const result = await action(gameId);
  console.log(`${capitalize(commandName)}:`, result);
}

async function advanceStage(
  commandName: string,
  action: (gameId: number) => Promise<void>
): Promise<void> {
  const gameId = getRequiredGameId(commandName);
  await action(gameId);
  console.log(`${capitalize(commandName)} complete.`);
}

async function showGame(argv: string[]): Promise<void> {
  const [gameIdRaw] = argv;
  if (!gameIdRaw) {
    throw usageError("show <gameId>");
  }
  const gameId = parseNumberArg(gameIdRaw, "gameId");
  const game = await service.showGame(gameId);
  console.log(JSON.stringify(game, null, 2));
}

function getRequiredGameId(commandName: string): number {
  const [gameIdRaw] = args;
  if (!gameIdRaw) {
    throw usageError(`${commandName} <gameId>`);
  }
  return parseNumberArg(gameIdRaw, "gameId");
}

function parseNumberArg(raw: string, label: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${label}: ${raw}`);
  }
  return parsed;
}

function usageError(usage: string): Error {
  return new Error(`Usage: ${usage}`);
}

function printHelp(): void {
  console.log("Commands:");
  console.log("  init");
  console.log("  create-game");
  console.log("  add-player <gameId> <name> [seat]");
  console.log("  deal <gameId>");
  console.log("  flop <gameId>");
  console.log("  turn <gameId>");
  console.log("  river <gameId>");
  console.log("  showdown <gameId>");
  console.log("  reset <gameId>");
  console.log("  show <gameId>");
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  process.exit(1);
});
