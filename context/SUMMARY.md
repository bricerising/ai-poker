# Project Conversation Summary

This file tracks key decisions and steps taken during development so the project can be reproduced from scratch. Update it as changes are made.

## Current Stack

- TypeScript engine with SQLite state storage.
- OpenTelemetry metrics exported via OTLP/HTTP.
- React UI client communicating over HTTP.
- Node scripts: `npm run dev` (CLI), `npm run serve` (HTTP API).
- Docker Compose stack with OpenTelemetry Collector, Prometheus, and Grafana.
- OpenAPI spec served at `/openapi.json`.
- Engine performs graceful shutdown on SIGINT/SIGTERM.
- CORS enabled for the React UI (default origin `http://localhost:5173`).
- Keycloak provides authentication for the API and UIs.

## Implemented Features

- Texas Hold'em flow: create game, add up to 8 players, deal hands, deal flop/turn/river, showdown, reset hand.
- Betting now tracks pots, blinds/antes, player chip stacks, and supports check/call/fold/bet/raise with per-round contributions.
- Showdown evaluates best 5-card hands from 7 cards (standard 52-card deck, no wilds) and awards the pot to the winner(s).
- Persistent state in SQLite: players, hands, deck, community cards, and game stage.
- HTTP API in `src/server/index.ts`, with reusable handlers in `src/server/`.
- OpenTelemetry metrics in `src/telemetry.ts` (documented in `METRICS.md`).
- React admin UI in `ui/` plus a player UI in `ui-player/`.
- Grafana dashboard provisioned for the engine metrics.
- Player actions are recorded and advance turns in seat order.
- Grafana dashboard includes auth metrics from Keycloak-protected API.
- Players join via `/games/{gameId}/players/me` to bind their Keycloak subject.
- Dealer, small blind, and big blind rotate on each new hand; only the dealer can deal.
- The game creator starts the game; initial dealer is chosen randomly at start.
- Player UI remembers the last game id in local storage to restore seats on refresh.
- Player UI receives live updates via SSE at `/games/{gameId}/stream`.
- Player UI now shows chips/pot/current bet and supports bet/raise actions with amounts.
- Betting rounds auto-advance the deal (flop/turn/river/showdown) once all active players act.

## Key Files

- `src/db.ts` — SQLite schema and DB helper.
- `src/poker.ts` — game logic and stage transitions.
- `src/hand-evaluator.ts` — hand ranking and showdown comparisons.
- `src/server/index.ts` — HTTP API entrypoint; handler modules live in `src/server/`.
- `src/telemetry.ts` — OpenTelemetry metrics setup.
- `src/openapi.ts` — OpenAPI spec generator.
- `src/repository.ts` — persistence interface for game state.
- `src/sqlite-repository.ts` — SQLite-backed repository implementation.
- `src/index.ts` — CLI utility.
- `ui/` — React admin UI project (Vite + TypeScript).
- `ui-player/` — React player UI project (Vite + TypeScript).
- `context/METRICS.md` — list of emitted metrics and attributes.
- `context/AGENTS.md` — contributor guidelines.
- `docker-compose.yml`, `otel-collector-config.yaml`, `prometheus.yml` — local observability stack.
- `grafana/` — Grafana provisioning and dashboard.
- `keycloak/realm.json` — Keycloak realm, clients, and demo users.

## Reproduction Steps

1) Install dependencies: `npm install`.
2) Start the stack: `docker compose up --build`.
3) Engine API: `http://127.0.0.1:3000`.
4) Grafana: `http://localhost:3001` (dashboard "Poker Engine Metrics").
5) Run the admin UI with `npm install` + `npm run dev` in `ui/` or via Docker Compose (port `5173`).
6) Run the player UI with `npm install` + `npm run dev` in `ui-player/` or via Docker Compose (port `5174`).
7) Use the admin UI to create a game and deal cards; players join via the player UI.

## Notes

- Local SQLite file: `poker.sqlite` (ignored by git).
- React UIs expect the API at `http://127.0.0.1:3000`.
- Metrics export defaults to `http://localhost:4318/v1/metrics`.
- Keycloak runs at `http://localhost:8080` with demo users (admin/admin, player1..8/poker).
