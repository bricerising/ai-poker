import http from "node:http";
import { PokerDb } from "../db";
import { PokerGameService } from "../poker";
import { SqliteGameRepository } from "../sqlite-repository";
import { initTelemetry, shutdownTelemetry, telemetry } from "../telemetry";
import { buildOpenApiSpec } from "../openapi";
import { authenticateRequest, authenticateStreamSubject } from "./auth-http";
import { sendJson, readJson, setCorsHeaders, getRequestId } from "./http";
import {
  type HandlerResult,
  handleAddPlayer,
  handleCreateGame,
  handleDeal,
  handleFlop,
  handleGetPlayerMe,
  handleJoinPlayer,
  handleListGames,
  handlePlayerAction,
  handleReset,
  handleRiver,
  handleShowdown,
  handleShowGame,
  handleStartGame,
  handleTurn,
} from "./handlers";
import { parseGameId, parsePlayerActionPath } from "./paths";
import { StreamManager } from "./stream";
import { elapsedMs } from "./utils";

const PORT = Number(process.env.PORT ?? 3000);
const dbPath = process.env.POKER_DB ?? "poker.sqlite";
const corsOrigins = (process.env.CORS_ORIGINS ?? "http://localhost:5173,http://localhost:5174")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const authEnabled = process.env.AUTH_ENABLED !== "false";

const db = new PokerDb(dbPath);
const repository = new SqliteGameRepository(db);
const service = new PokerGameService(repository);
const streamManager = new StreamManager();

initTelemetry();

let isShuttingDown = false;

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
    setCorsHeaders(req, res, corsOrigins);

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
      const subject = await authenticateStreamSubject(url, authEnabled);
      if (authEnabled && !subject) {
        status = 401;
        sendJson(res, status, { ok: false, error: "Missing or invalid token." });
        telemetry.recordAction({ action, outcome: "error", error_type: "auth" }, elapsedMs(start));
        return;
      }
      setCorsHeaders(req, res, corsOrigins);
      streamManager.handleStreamRequest(req, res, gameId, subject, service, repository);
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
      authPayload = authResult.value;
    }

    if (method === "POST" && pathname === "/games") {
      route = "POST /games";
      action = "create_game";
      const result = await handleCreateGame({ repository, service }, authPayload);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      const createdGameId = typeof result.body.gameId === "number" ? result.body.gameId : null;
      if (result.outcome === "success" && createdGameId) {
        void streamManager.publishGameUpdate(createdGameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/start")) {
      route = "POST /games/:id/start";
      action = "start_game";
      const gameId = parseGameId(pathname);
      const result = await handleStartGame({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      recordHandlerAction(action, result, start);
      return;
    }

    if (method === "GET" && pathname === "/games") {
      route = "GET /games";
      action = "list_games";
      const result = await handleListGames({ repository, service });
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      return;
    }

    if (method === "GET" && pathname.endsWith("/players/me")) {
      route = "GET /games/:id/players/me";
      action = "get_player";
      const gameId = parseGameId(pathname);
      const result = await handleGetPlayerMe({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      return;
    }

    if (method === "GET" && pathname.startsWith("/games/")) {
      route = "GET /games/:id";
      action = "show_game";
      const gameId = parseGameId(pathname);
      const result = await handleShowGame({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      return;
    }

    if (method === "POST" && pathname.endsWith("/players") && !pathname.endsWith("/players/me")) {
      route = "POST /games/:id/players";
      action = "add_player";
      const gameId = parseGameId(pathname);
      const bodyResult = await readJson(req);
      if (!bodyResult.ok) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid JSON body." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const result = await handleAddPlayer({ repository, service }, gameId, bodyResult.value);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/players/me")) {
      route = "POST /games/:id/players/me";
      action = "join_player";
      const gameId = parseGameId(pathname);
      const bodyResult = await readJson(req);
      if (!bodyResult.ok) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid JSON body." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const result = await handleJoinPlayer({ repository, service }, authPayload, gameId, bodyResult.value);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/action")) {
      route = "POST /games/:id/players/:playerId/action";
      action = "player_action";
      const pathIds = parsePlayerActionPath(pathname);
      const bodyResult = await readJson(req);
      if (!bodyResult.ok) {
        status = 400;
        sendJson(res, status, { ok: false, error: "Invalid JSON body." });
        telemetry.recordAction({ action, outcome: "error", error_type: "validation" }, elapsedMs(start));
        return;
      }
      const result = await handlePlayerAction(
        { repository, service },
        pathIds?.gameId ?? null,
        pathIds?.playerId ?? null,
        bodyResult.value
      );
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && pathIds?.gameId) {
        void streamManager.publishGameUpdate(pathIds.gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/deal")) {
      route = "POST /games/:id/deal";
      action = "deal";
      const gameId = parseGameId(pathname);
      const result = await handleDeal({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/flop")) {
      route = "POST /games/:id/flop";
      action = "flop";
      const gameId = parseGameId(pathname);
      const result = await handleFlop({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/turn")) {
      route = "POST /games/:id/turn";
      action = "turn";
      const gameId = parseGameId(pathname);
      const result = await handleTurn({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/river")) {
      route = "POST /games/:id/river";
      action = "river";
      const gameId = parseGameId(pathname);
      const result = await handleRiver({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/showdown")) {
      route = "POST /games/:id/showdown";
      action = "showdown";
      const gameId = parseGameId(pathname);
      const result = await handleShowdown({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
      return;
    }

    if (method === "POST" && pathname.endsWith("/reset")) {
      route = "POST /games/:id/reset";
      action = "reset";
      const gameId = parseGameId(pathname);
      const result = await handleReset({ repository, service }, authPayload, gameId);
      status = result.status;
      sendJson(res, status, result.body);
      recordHandlerAction(action, result, start);
      if (result.outcome === "success" && gameId) {
        void streamManager.publishGameUpdate(gameId, service, repository);
      }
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
    telemetry.recordAction({ action, outcome: "error", error_type: "exception" }, elapsedMs(start));
  } finally {
    const durationMs = elapsedMs(start);
    telemetry.recordRequest({ route, method, action, status }, durationMs, status);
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

function recordHandlerAction(action: string, result: HandlerResult, start: bigint): void {
  const attributes: Record<string, string | number | boolean> = {
    action,
    outcome: result.outcome,
  };
  if (result.errorType) {
    attributes.error_type = result.errorType;
  }
  if (result.metrics) {
    Object.assign(attributes, result.metrics);
  }
  telemetry.recordAction(attributes, elapsedMs(start));
}
