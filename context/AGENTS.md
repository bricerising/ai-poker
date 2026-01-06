# Repository Guidelines

This repository contains a TypeScript Texas Hold'em engine with local SQLite state storage and a React UI that talks to the engine over HTTP. Keep changes small, explicit, and aligned with the structure and conventions below.

## Project Structure & Module Organization

- `src/` holds TypeScript source code.
- `src/db.ts` wraps SQLite access and schema setup.
- `src/poker.ts` contains game logic (deck, dealing, state updates).
- `src/hand-evaluator.ts` ranks 5-card hands from the 7-card pool.
- `src/index.ts` exposes a simple CLI for creating games and dealing hands.
- `src/server/index.ts` provides the HTTP API; reusable handlers live in `src/server/`.
- `src/openapi.ts` generates the OpenAPI spec for the HTTP API.
- `src/repository.ts` defines the game persistence interface.
- `src/sqlite-repository.ts` implements the repository using SQLite.
- `ui/` contains the React admin UI (Vite + TypeScript).
- `ui-player/` contains the React player UI (Vite + TypeScript).
- `keycloak/realm.json` seeds Keycloak users and clients.
- `poker.sqlite` is the local database file created at runtime (do not commit).
- `context/METRICS.md` documents OpenTelemetry metrics emitted by the engine.
- `docker-compose.yml`, `otel-collector-config.yaml`, `prometheus.yml` configure local observability.

Add new modules under `src/` and keep cross-module responsibilities narrow.

## Build, Test, and Development Commands

- `npm run dev` — run the CLI in TypeScript via `tsx`.
- `npm run build` — build engine + React UI from repo root.
- `npm run build:engine` — compile TypeScript to `dist/`.
- `npm run build:ui` — build the React UI.
- `npm run build:player-ui` — build the player UI.
- `npm start` — run the compiled CLI from `dist/`.
- `npm run serve` — start the HTTP API for the React UIs.
- `docker compose up --build` — run engine + OTEL collector + Prometheus + Grafana.

Example usage:

- `npm run dev -- init`
- `npm run dev -- create-game`
- `npm run dev -- add-player 1 "Alice" 1`
- `npm run dev -- deal 1`
- `npm run dev -- flop 1`
- `npm run dev -- turn 1`
- `npm run dev -- river 1`
- `npm run dev -- showdown 1`
- `npm run dev -- reset 1`
- `npm run dev -- show 1`

React UI workflow:

- Run `npm install` and `npm run dev` in `ui/`.
- Run `npm install` and `npm run dev` in `ui-player/` for player UI.
- Or run `docker compose up --build` and open `http://localhost:5173`.
- OpenAPI spec available at `http://127.0.0.1:3000/openapi.json`.

## Coding Style & Naming Conventions

- TypeScript, 2-space indentation, semicolons enabled.
- `camelCase` for variables/functions, `PascalCase` for classes/types.
- File names use `kebab-case` (e.g., `poker-service.ts`) if new files are added.
- Follow conventions in `context/STYLES.md` for readability, error handling, and explicit data flow.

Add formatting or lint tooling before broad refactors to keep diffs stable.


## Observability & Metrics

- Metrics export via OTLP/HTTP. Configure `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_METRIC_EXPORT_INTERVAL_MS`.
- Disable metrics with `OTEL_METRICS_ENABLED=false`.
- Grafana runs at `http://localhost:3001` with the "Poker Engine Metrics" dashboard.

## API & Runtime

- CORS origins default to `http://localhost:5173` and `http://localhost:5174` via `CORS_ORIGINS`.
- The API includes `GET /games`, `/openapi.json`, and player actions at `/games/{gameId}/players/{playerId}/action`.
- Players should join via `POST /games/{gameId}/players/me` (Keycloak subject-bound).
- Players can restore their seat via `GET /games/{gameId}/players/me`.
- Game creators start the game via `POST /games/{gameId}/start`, which assigns the initial dealer at random.
- Keycloak is the identity provider; `AUTH_ENABLED` controls enforcement.
- Demo users are defined in `keycloak/realm.json` (admin/admin, player1..8/poker).
- Dealing is restricted to the current dealer; dealer/blinds rotate each hand, and stages auto-advance when betting completes.
- Betting supports check/call/fold/bet/raise, tracks pot + per-round contributions, and uses blinds/antes from game config.
- Player UI listens for live updates via `/games/{gameId}/stream` (SSE).
- The engine uses a standard 52-card deck with no wilds; hand rankings follow Texas Hold'em rules.

## Runtime Behavior

- The engine listens for `SIGINT`/`SIGTERM` and shuts down gracefully (HTTP server + telemetry). Keep this behavior intact.

## Testing Guidelines

Tests are not configured yet. When added, use a single framework (e.g., `vitest` or `jest`) and document:

- File naming (e.g., `*.test.ts` under `tests/`).
- The command to run all tests locally and in CI.
- Coverage expectations for core game logic.

## Commit & Pull Request Guidelines

Until commit history establishes a convention, use short, imperative messages:

- `feat: add dealing logic`
- `fix: enforce max players`

PRs should include a concise description, relevant issue links, and commands run.

## Security & Configuration Tips

Keep database files and secrets local. Use `.env` or local config files ignored by git for credentials or API keys.
