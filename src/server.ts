import http from "node:http";
import { PokerDb } from "./db";
import { PokerGameService } from "./poker";
import { SqliteGameRepository } from "./sqlite-repository";
import { initTelemetry, shutdownTelemetry, telemetry } from "./telemetry";
import { buildOpenApiSpec } from "./openapi";
import { resolveIssuer, verifyAccessToken } from "./auth";

const PORT = Number(process.env.PORT ?? 3000);
const dbPath = process.env.POKER_DB ?? "poker.sqlite";
const corsOrigins = (process.env.CORS_ORIGINS ?? "http://localhost:5173,http://localhost:5174")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const authEnabled = process.env.AUTH_ENABLED !== "false";
const streamClients = new Map<number, Set<{ res: http.ServerResponse; subject: string | null }>>();

const db = new PokerDb(dbPath);
const repository = new SqliteGameRepository(db);
const service = new PokerGameService(repository);

initTelemetry();

let isShuttingDown = false;

type JsonObject = Record<string, unknown>;
type JsonResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

type AddPlayerPayload = {
  name: string;
  seat?: number;
};

function sendJson(res: http.ServerResponse, status: number, payload: JsonObject) {
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJson(req: http.IncomingMessage): Promise<JsonResult> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  if (chunks.length === 0) {
    return { ok: true, value: {} };
  }
  const body = Buffer.concat(chunks).toString("utf8");
  try {
    return { ok: true, value: JSON.parse(body) as JsonObject };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON.";
    return { ok: false, error: message };
  }
}

function parseGameId(pathname: string): number | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 2 || parts[0] !== "games") {
    return null;
  }
  const id = Number(parts[1]);
  return Number.isFinite(id) ? id : null;
}

async function ensureSchema() {
  await repository.initSchema();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseAddPlayerPayload(value: unknown): AddPlayerPayload | null {
  if (!isRecord(value)) {
    return null;
  }
  const name = typeof value.name === "string" ? value.name.trim() : "";
  if (!name) {
    return null;
  }
  if (value.seat === undefined) {
    return { name };
  }
  if (typeof value.seat !== "number" || !Number.isFinite(value.seat)) {
    return null;
  }
  return { name, seat: value.seat };
}

function parseJoinPayload(value: unknown, fallbackName: string): AddPlayerPayload | null {
  if (!isRecord(value)) {
    return { name: fallbackName };
  }
  const rawName = typeof value.name === "string" ? value.name.trim() : "";
  const name = rawName || fallbackName;
  if (!name) {
    return null;
  }
  if (value.seat === undefined) {
    return { name };
  }
  if (typeof value.seat !== "number" || !Number.isFinite(value.seat)) {
    return null;
  }
  return { name, seat: value.seat };
}

function getRequestId(req: http.IncomingMessage): string | null {
  const header = req.headers["x-request-id"] ?? req.headers["x-correlation-id"];
  if (Array.isArray(header)) {
    return header[0] ?? null;
  }
  return typeof header === "string" ? header : null;
}

function parsePlayerAction(value: unknown): { action: string } | null {
  if (!isRecord(value)) {
    return null;
  }
  const action = typeof value.action === "string" ? value.action.trim() : "";
  if (!action) {
    return null;
  }
  const allowed = new Set(["check", "call", "fold"]);
  if (!allowed.has(action)) {
    return null;
  }
  return { action };
}

function setCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
  const origin = req.headers.origin ?? "";
  if (origin && corsOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type,Authorization,X-Request-Id,X-Correlation-Id"
  );
}

const server = http.createServer(async (req, res) => {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const { pathname } = url;
  const start = process.hrtime.bigint();
  const requestId = getRequestId(req);
  let authPayload: Record<string, unknown> | null = null;
  let route = "unknown";
  let action = "unknown";
  let status = 500;

  try {
    setCorsHeaders(req, res);

    if (method === "OPTIONS") {
      route = "OPTIONS *";
      action = "cors_preflight";
      status = 204;
      res.writeHead(status);
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/health") {
      route = "GET /health";
      action = "health";
      status = 200;
      sendJson(res, status, { ok: true });
      return;
    }

    if (method === "GET" && pathname === "/openapi.json") {
      route = "GET /openapi.json";
      action = "openapi";
      status = 200;
      const baseUrl = `http://${req.headers.host ?? "localhost:3000"}`;
      const spec = buildOpenApiSpec(baseUrl);
      sendJson(res, status, spec);
      return;
    }

    if (method === "GET" && pathname.endsWith("/stream")) {
      route = "GET /games/:id/stream";
      action = "stream_game";
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const subject = await authenticateStreamSubject(url);
      if (authEnabled && !subject) {
        status = 401;
        sendJson(res, status, { ok: false, error: "Missing or invalid token." });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      setCorsHeaders(req, res);
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      const client = { res, subject };
      const clients = streamClients.get(gameId) ?? new Set();
      clients.add(client);
      streamClients.set(gameId, clients);

      const game = await service.showGame(gameId);
      const masked = await maskCardsForSubject(gameId, subject, game);
      const isCreator = await isGameCreator(gameId, subject ? { sub: subject } : null);
      sendSse(res, "game", { game: { ...masked, isCreator } });

      req.on("close", () => {
        const existing = streamClients.get(gameId);
        if (!existing) {
          return;
        }
        existing.delete(client);
        if (existing.size === 0) {
          streamClients.delete(gameId);
        }
      });
      return;
    }

    if (authEnabled) {
      const authResult = await authenticateRequest(req);
      if (!authResult.ok) {
        route = `${method} ${pathname}`;
        action = "auth_failed";
        status = 401;
        sendJson(res, status, { ok: false, error: authResult.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      authPayload = authResult.value as Record<string, unknown>;
    }

    if (method === "POST" && pathname === "/games") {
      route = "POST /games";
      action = "create_game";
      await ensureSchema();
      const createdBy = getAuthSubject(authPayload);
      const gameId = await service.createGame(createdBy ?? null);
      status = 201;
      sendJson(res, status, { ok: true, gameId });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/start")) {
      route = "POST /games/:id/start";
      action = "start_game";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const creatorAllowed = await isGameCreator(gameId, authPayload);
      if (!creatorAllowed) {
        const subject = getAuthSubject(authPayload);
        if (subject) {
          const creator = await repository.getGameCreator(gameId);
          const player = await repository.getPlayerByAuthSubject(gameId, subject);
          if (!creator && player) {
            await repository.setGameCreator(gameId, subject);
            status = 200;
            const turnState = await service.startGame(gameId);
            sendJson(res, status, { ok: true, turnState });
            telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
            return;
          }
        }
        status = 403;
        sendJson(res, status, { ok: false, error: "Only the game creator can start the game." });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const turnState = await service.startGame(gameId);
      status = 200;
      sendJson(res, status, { ok: true, turnState });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "GET" && pathname === "/games") {
      route = "GET /games";
      action = "list_games";
      await ensureSchema();
      const games = await service.listGames();
      status = 200;
      sendJson(res, status, { ok: true, games });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      return;
    }

    if (method === "GET" && pathname.endsWith("/players/me")) {
      route = "GET /games/:id/players/me";
      action = "get_player";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const subject = getAuthSubject(authPayload);
      if (!subject) {
        status = 401;
        sendJson(res, status, { ok: false, error: "Missing subject claim." });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const player = await repository.getPlayerByAuthSubject(gameId, subject);
      if (!player) {
        status = 404;
        sendJson(res, status, { ok: false, error: "Player not found." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      status = 200;
      sendJson(res, status, {
        ok: true,
        player: {
          id: player.id,
          name: player.name,
          seat: player.seat,
        },
      });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      return;
    }

    if (method === "GET" && pathname.startsWith("/games/")) {
      route = "GET /games/:id";
      action = "show_game";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const game = await service.showGame(gameId);
      const maskedGame = await maskCardsForPlayer(gameId, authPayload, game);
      const isCreator = await isGameCreator(gameId, authPayload);
      status = 200;
      sendJson(res, status, { ok: true, game: { ...maskedGame, isCreator } });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      return;
    }

    if (method === "POST" && pathname.endsWith("/players") && !pathname.endsWith("/players/me")) {
      route = "POST /games/:id/players";
      action = "add_player";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const bodyResult = await readJson(req);
      if (!bodyResult.ok) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid JSON body." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const payload = parseAddPlayerPayload(bodyResult.value);
      if (!payload) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Player name is required." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const playerId = await service.addPlayer(gameId, payload.name, payload.seat);
      status = 201;
      sendJson(res, status, { ok: true, playerId });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/players/me")) {
      route = "POST /games/:id/players/me";
      action = "join_player";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const subject = getAuthSubject(authPayload);
      if (!subject) {
        status = 401;
        sendJson(res, status, { ok: false, error: "Missing subject claim." });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const displayName = getAuthDisplayName(authPayload);
      const bodyResult = await readJson(req);
      if (!bodyResult.ok) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid JSON body." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const payload = parseJoinPayload(bodyResult.value, displayName);
      if (!payload) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Player name is required." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const playerId = await service.addPlayer(gameId, payload.name, payload.seat, subject);
      status = 201;
      sendJson(res, status, { ok: true, playerId });
      telemetry.recordAction({ action, outcome: "success" }, elapsedMs(start));
      void publishGameUpdate(gameId);
      return;
    }
    if (method === "POST" && pathname.endsWith("/action")) {
      route = "POST /games/:id/players/:playerId/action";
      action = "player_action";
      await ensureSchema();
      const pathParts = pathname.split("/").filter(Boolean);
      const gameId = Number(pathParts[1]);
      const playerId = Number(pathParts[3]);
      if (!Number.isFinite(gameId) || !Number.isFinite(playerId)) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game or player id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const bodyResult = await readJson(req);
      if (!bodyResult.ok) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid JSON body." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const actionPayload = parsePlayerAction(bodyResult.value);
      if (!actionPayload) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Action must be one of check, call, fold." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      await service.recordPlayerAction(gameId, playerId, actionPayload.action);
      status = 200;
      sendJson(res, status, { ok: true });
      telemetry.recordAction(
        { action, outcome: "success", player_action: actionPayload.action },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/deal")) {
      route = "POST /games/:id/deal";
      action = "deal";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const dealerCheck = await requireDealer(gameId, authPayload);
      if (!dealerCheck.ok) {
        status = 403;
        sendJson(res, status, { ok: false, error: dealerCheck.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const hands = await service.dealHands(gameId);
      status = 200;
      sendJson(res, status, { ok: true, hands });
      telemetry.recordAction(
        { action, outcome: "success", stage: "preflop" },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/flop")) {
      route = "POST /games/:id/flop";
      action = "flop";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const dealerCheck = await requireDealer(gameId, authPayload);
      if (!dealerCheck.ok) {
        status = 403;
        sendJson(res, status, { ok: false, error: dealerCheck.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const community = await service.dealFlop(gameId);
      status = 200;
      sendJson(res, status, { ok: true, community });
      telemetry.recordAction(
        { action, outcome: "success", stage: "flop" },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/turn")) {
      route = "POST /games/:id/turn";
      action = "turn";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const dealerCheck = await requireDealer(gameId, authPayload);
      if (!dealerCheck.ok) {
        status = 403;
        sendJson(res, status, { ok: false, error: dealerCheck.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const community = await service.dealTurn(gameId);
      status = 200;
      sendJson(res, status, { ok: true, community });
      telemetry.recordAction(
        { action, outcome: "success", stage: "turn" },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/river")) {
      route = "POST /games/:id/river";
      action = "river";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const dealerCheck = await requireDealer(gameId, authPayload);
      if (!dealerCheck.ok) {
        status = 403;
        sendJson(res, status, { ok: false, error: dealerCheck.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      const community = await service.dealRiver(gameId);
      status = 200;
      sendJson(res, status, { ok: true, community });
      telemetry.recordAction(
        { action, outcome: "success", stage: "river" },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/showdown")) {
      route = "POST /games/:id/showdown";
      action = "showdown";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const dealerCheck = await requireDealer(gameId, authPayload);
      if (!dealerCheck.ok) {
        status = 403;
        sendJson(res, status, { ok: false, error: dealerCheck.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      await service.showDown(gameId);
      status = 200;
      sendJson(res, status, { ok: true });
      telemetry.recordAction(
        { action, outcome: "success", stage: "showdown" },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    if (method === "POST" && pathname.endsWith("/reset")) {
      route = "POST /games/:id/reset";
      action = "reset";
      await ensureSchema();
      const gameId = parseGameId(pathname);
      if (!gameId) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid game id." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const dealerCheck = await requireDealer(gameId, authPayload);
      if (!dealerCheck.ok) {
        status = 403;
        sendJson(res, status, { ok: false, error: dealerCheck.error });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      await service.resetHand(gameId);
      status = 200;
      sendJson(res, status, { ok: true });
      telemetry.recordAction(
        { action, outcome: "success", stage: "waiting" },
        elapsedMs(start)
      );
      void publishGameUpdate(gameId);
      return;
    }

    route = `${method} ${pathname}`;
    action = "not_found";
    status = 404;
    sendJson(res, status, { ok: false, error: "Not found." });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected error.";
    logError("request_failed", {
      action,
      method,
      pathname,
      requestId,
      error: message,
    });
    status = 500;
    if (res.headersSent) {
      res.end();
      return;
    }
    sendJson(res, status, { ok: false, error: message });
    telemetry.recordAction(
      { action, outcome: "error", error_type: "exception" },
      elapsedMs(start)
    );
  } finally {
    const durationMs = elapsedMs(start);
    telemetry.recordRequest(
      { route, method, action, status },
      durationMs,
      status
    );
    logRequest({
      action,
      method,
      pathname,
      requestId,
      route,
      status,
      durationMs,
    });
  }
});

server.listen(PORT, () => {
  console.log(`Poker server listening on http://localhost:${PORT}`);
});

async function gracefulShutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`[shutdown] received ${signal}`);
  await shutdownTelemetry();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  process.exit(0);
}

process.on("SIGINT", () => {
  void gracefulShutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void gracefulShutdown("SIGTERM");
});

function elapsedMs(start: bigint): number {
  const diff = process.hrtime.bigint() - start;
  return Number(diff) / 1_000_000;
}

function logRequest(context: {
  action: string;
  method: string;
  pathname: string;
  requestId: string | null;
  route: string;
  status: number;
  durationMs: number;
}): void {
  const requestId = context.requestId ?? "none";
  console.log(
    `[request] method=${context.method} path=${context.pathname} route=${context.route}` +
      ` status=${context.status} action=${context.action} durationMs=${context.durationMs.toFixed(1)}` +
      ` requestId=${requestId}`
  );
}

function logError(event: string, context: Record<string, unknown>): void {
  const payload = { event, ...context };
  console.error(`[error] ${JSON.stringify(payload)}`);
}

function getAuthSubject(payload: Record<string, unknown> | null): string | null {
  if (!payload) {
    return null;
  }
  const sub = payload.sub;
  return typeof sub === "string" ? sub : null;
}

function getAuthDisplayName(payload: Record<string, unknown> | null): string {
  if (!payload) {
    return "";
  }
  const preferred = payload.preferred_username;
  const name = payload.name;
  if (typeof preferred === "string" && preferred) {
    return preferred;
  }
  if (typeof name === "string" && name) {
    return name;
  }
  return "";
}

async function requireDealer(
  gameId: number,
  payload: Record<string, unknown> | null
): Promise<JsonResult> {
  const subject = getAuthSubject(payload);
  if (!subject) {
    return { ok: false, error: "Missing subject claim." };
  }
  const player = await repository.getPlayerByAuthSubject(gameId, subject);
  if (!player) {
    return { ok: false, error: "You are not seated in this game." };
  }
  const turnState = await repository.getTurnState(gameId);
  const dealerSeat = turnState.dealerSeat;
  if (!dealerSeat) {
    return { ok: false, error: "Game has not started yet." };
  }
  if (player.seat !== dealerSeat) {
    return { ok: false, error: `Only seat ${dealerSeat} can deal.` };
  }
  return { ok: true, value: { playerId: player.id } };
}

async function isGameCreator(
  gameId: number,
  payload: Record<string, unknown> | null
): Promise<boolean> {
  const subject = getAuthSubject(payload);
  if (!subject) {
    return false;
  }
  const creator = await repository.getGameCreator(gameId);
  return creator === subject;
}

async function authenticateRequest(req: http.IncomingMessage): Promise<JsonResult> {
  const authHeader = req.headers.authorization ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    telemetry.recordAuth({ outcome: "error", reason: "missing_token" }, 0);
    return { ok: false, error: "Missing bearer token." };
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    telemetry.recordAuth({ outcome: "error", reason: "missing_token" }, 0);
    return { ok: false, error: "Missing bearer token." };
  }
  const start = process.hrtime.bigint();
  const result = await verifyAccessToken(token);
  const durationMs = elapsedMs(start);
  if (!result.ok) {
    telemetry.recordAuth({ outcome: "error", reason: "invalid_token" }, durationMs);
    return { ok: false, error: "Invalid or expired token." };
  }
  telemetry.recordAuth({ outcome: "success", issuer: resolveIssuer() }, durationMs);
  return { ok: true, value: result.payload };
}

async function authenticateStreamSubject(url: URL): Promise<string | null> {
  if (!authEnabled) {
    return null;
  }
  const token = url.searchParams.get("token");
  if (!token) {
    telemetry.recordAuth({ outcome: "error", reason: "missing_token" }, 0);
    return null;
  }
  const start = process.hrtime.bigint();
  const result = await verifyAccessToken(token);
  const durationMs = elapsedMs(start);
  if (!result.ok) {
    telemetry.recordAuth({ outcome: "error", reason: "invalid_token" }, durationMs);
    return null;
  }
  telemetry.recordAuth({ outcome: "success", issuer: resolveIssuer() }, durationMs);
  const sub = result.payload.sub;
  return typeof sub === "string" ? sub : null;
}

async function maskCardsForPlayer(
  gameId: number,
  payload: Record<string, unknown> | null,
  game: {
    players: Array<{ id: number; name: string; seat: number; cards: string[] | null }>;
    deckCount: number;
    community: string[];
    stage: string;
    currentTurnSeat: number | null;
    dealerSeat: number | null;
    smallBlindSeat: number | null;
    bigBlindSeat: number | null;
  }
) {
  const subject = getAuthSubject(payload);
  return maskCardsForSubject(gameId, subject, game);
}

async function maskCardsForSubject(
  gameId: number,
  subject: string | null,
  game: {
    players: Array<{ id: number; name: string; seat: number; cards: string[] | null }>;
    deckCount: number;
    community: string[];
    stage: string;
    currentTurnSeat: number | null;
    dealerSeat: number | null;
    smallBlindSeat: number | null;
    bigBlindSeat: number | null;
  }
) {
  if (!subject) {
    return game;
  }
  const player = await repository.getPlayerByAuthSubject(gameId, subject);
  if (!player) {
    return game;
  }
  return {
    ...game,
    players: game.players.map((entry) => ({
      ...entry,
      cards: entry.id === player.id ? entry.cards : null,
    })),
  };
}

function sendSse(res: http.ServerResponse, event: string, payload: JsonObject): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function publishGameUpdate(gameId: number): Promise<void> {
  const clients = streamClients.get(gameId);
  if (!clients || clients.size === 0) {
    return;
  }
  const game = await service.showGame(gameId);
  await Promise.all(
    Array.from(clients).map(async (client) => {
      const masked = await maskCardsForSubject(gameId, client.subject, game);
      const isCreator = await isGameCreator(gameId, client.subject ? { sub: client.subject } : null);
      sendSse(client.res, "game", { game: { ...masked, isCreator } });
    })
  );
}
