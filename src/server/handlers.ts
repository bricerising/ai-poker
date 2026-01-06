import { PokerGameService } from "../poker";
import { GameRepository } from "../repository";
import {
  getAuthDisplayName,
  getAuthSubject,
  isGameCreator,
  maskCardsForSubject,
  requireDealer,
} from "./auth-helpers";
import { parseAddPlayerPayload, parseJoinPayload, parsePlayerAction } from "./payloads";
import { JsonObject } from "./types";

export type HandlerContext = {
  repository: GameRepository;
  service: PokerGameService;
};

export type HandlerResult = {
  status: number;
  body: JsonObject;
  outcome: "success" | "error";
  errorType?: "validation" | "auth";
  metrics?: Record<string, string>;
};

async function ensureSchema(context: HandlerContext): Promise<void> {
  await context.repository.initSchema();
}

function invalidGameId(): HandlerResult {
  return {
    status: 400,
    body: { ok: false, error: "Invalid game id." },
    outcome: "error",
    errorType: "validation",
  };
}

function invalidPlayerId(): HandlerResult {
  return {
    status: 400,
    body: { ok: false, error: "Invalid game or player id." },
    outcome: "error",
    errorType: "validation",
  };
}

export async function handleCreateGame(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null
): Promise<HandlerResult> {
  await ensureSchema(context);
  const createdBy = getAuthSubject(authPayload);
  const gameId = await context.service.createGame(createdBy ?? null);
  return {
    status: 201,
    body: { ok: true, gameId },
    outcome: "success",
  };
}

export async function handleStartGame(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const creatorAllowed = await isGameCreator(context.repository, gameId, authPayload);
  if (!creatorAllowed) {
    const subject = getAuthSubject(authPayload);
    if (subject) {
      const creator = await context.repository.getGameCreator(gameId);
      const player = await context.repository.getPlayerByAuthSubject(gameId, subject);
      if (!creator && player) {
        await context.repository.setGameCreator(gameId, subject);
        const turnState = await context.service.startGame(gameId);
        return {
          status: 200,
          body: { ok: true, turnState },
          outcome: "success",
        };
      }
    }
    return {
      status: 403,
      body: { ok: false, error: "Only the game creator can start the game." },
      outcome: "error",
      errorType: "auth",
    };
  }
  const turnState = await context.service.startGame(gameId);
  return {
    status: 200,
    body: { ok: true, turnState },
    outcome: "success",
  };
}

export async function handleListGames(context: HandlerContext): Promise<HandlerResult> {
  await ensureSchema(context);
  const games = await context.service.listGames();
  return {
    status: 200,
    body: { ok: true, games },
    outcome: "success",
  };
}

export async function handleShowGame(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const game = await context.service.showGame(gameId);
  const subject = getAuthSubject(authPayload);
  const maskedGame = await maskCardsForSubject(context.repository, gameId, subject, game);
  const creator = await isGameCreator(context.repository, gameId, authPayload);
  return {
    status: 200,
    body: { ok: true, game: { ...maskedGame, isCreator: creator } },
    outcome: "success",
  };
}

export async function handleGetPlayerMe(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const subject = getAuthSubject(authPayload);
  if (!subject) {
    return {
      status: 401,
      body: { ok: false, error: "Missing subject claim." },
      outcome: "error",
      errorType: "auth",
    };
  }
  const player = await context.repository.getPlayerByAuthSubject(gameId, subject);
  if (!player) {
    return {
      status: 404,
      body: { ok: false, error: "Player not found." },
      outcome: "error",
      errorType: "validation",
    };
  }
  return {
    status: 200,
    body: {
      ok: true,
      player: {
        id: player.id,
        name: player.name,
        seat: player.seat,
      },
    },
    outcome: "success",
  };
}

export async function handleAddPlayer(
  context: HandlerContext,
  gameId: number | null,
  payload: unknown
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const parsed = parseAddPlayerPayload(payload);
  if (!parsed) {
    return {
      status: 400,
      body: { ok: false, error: "Player name is required." },
      outcome: "error",
      errorType: "validation",
    };
  }
  const playerId = await context.service.addPlayer(gameId, parsed.name, parsed.seat);
  return {
    status: 201,
    body: { ok: true, playerId },
    outcome: "success",
  };
}

export async function handleJoinPlayer(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null,
  payload: unknown
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const subject = getAuthSubject(authPayload);
  if (!subject) {
    return {
      status: 401,
      body: { ok: false, error: "Missing subject claim." },
      outcome: "error",
      errorType: "auth",
    };
  }
  const displayName = getAuthDisplayName(authPayload);
  const parsed = parseJoinPayload(payload, displayName);
  if (!parsed) {
    return {
      status: 400,
      body: { ok: false, error: "Player name is required." },
      outcome: "error",
      errorType: "validation",
    };
  }
  const playerId = await context.service.addPlayer(gameId, parsed.name, parsed.seat, subject);
  return {
    status: 201,
    body: { ok: true, playerId },
    outcome: "success",
  };
}

export async function handlePlayerAction(
  context: HandlerContext,
  gameId: number | null,
  playerId: number | null,
  payload: unknown
): Promise<HandlerResult> {
  if (!gameId || !playerId) {
    return invalidPlayerId();
  }
  await ensureSchema(context);
  const parsed = parsePlayerAction(payload);
  if (!parsed) {
    return {
      status: 400,
      body: { ok: false, error: "Action must be one of check, call, fold, bet, raise." },
      outcome: "error",
      errorType: "validation",
    };
  }
  await context.service.recordPlayerAction(gameId, playerId, parsed.action, parsed.amount);
  return {
    status: 200,
    body: { ok: true },
    outcome: "success",
    metrics: { player_action: parsed.action },
  };
}

export async function handleDeal(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const dealerCheck = await requireDealer(context.repository, gameId, authPayload);
  if (!dealerCheck.ok) {
    return {
      status: 403,
      body: { ok: false, error: dealerCheck.error },
      outcome: "error",
      errorType: "auth",
    };
  }
  const hands = await context.service.dealHands(gameId);
  return {
    status: 200,
    body: { ok: true, hands },
    outcome: "success",
    metrics: { stage: "preflop" },
  };
}

export async function handleFlop(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const dealerCheck = await requireDealer(context.repository, gameId, authPayload);
  if (!dealerCheck.ok) {
    return {
      status: 403,
      body: { ok: false, error: dealerCheck.error },
      outcome: "error",
      errorType: "auth",
    };
  }
  const community = await context.service.dealFlop(gameId);
  return {
    status: 200,
    body: { ok: true, community },
    outcome: "success",
    metrics: { stage: "flop" },
  };
}

export async function handleTurn(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const dealerCheck = await requireDealer(context.repository, gameId, authPayload);
  if (!dealerCheck.ok) {
    return {
      status: 403,
      body: { ok: false, error: dealerCheck.error },
      outcome: "error",
      errorType: "auth",
    };
  }
  const community = await context.service.dealTurn(gameId);
  return {
    status: 200,
    body: { ok: true, community },
    outcome: "success",
    metrics: { stage: "turn" },
  };
}

export async function handleRiver(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const dealerCheck = await requireDealer(context.repository, gameId, authPayload);
  if (!dealerCheck.ok) {
    return {
      status: 403,
      body: { ok: false, error: dealerCheck.error },
      outcome: "error",
      errorType: "auth",
    };
  }
  const community = await context.service.dealRiver(gameId);
  return {
    status: 200,
    body: { ok: true, community },
    outcome: "success",
    metrics: { stage: "river" },
  };
}

export async function handleShowdown(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const dealerCheck = await requireDealer(context.repository, gameId, authPayload);
  if (!dealerCheck.ok) {
    return {
      status: 403,
      body: { ok: false, error: dealerCheck.error },
      outcome: "error",
      errorType: "auth",
    };
  }
  await context.service.showDown(gameId);
  return {
    status: 200,
    body: { ok: true },
    outcome: "success",
    metrics: { stage: "showdown" },
  };
}

export async function handleReset(
  context: HandlerContext,
  authPayload: Record<string, unknown> | null,
  gameId: number | null
): Promise<HandlerResult> {
  if (!gameId) {
    return invalidGameId();
  }
  await ensureSchema(context);
  const dealerCheck = await requireDealer(context.repository, gameId, authPayload);
  if (!dealerCheck.ok) {
    return {
      status: 403,
      body: { ok: false, error: dealerCheck.error },
      outcome: "error",
      errorType: "auth",
    };
  }
  await context.service.resetHand(gameId);
  return {
    status: 200,
    body: { ok: true },
    outcome: "success",
    metrics: { stage: "waiting" },
  };
}
