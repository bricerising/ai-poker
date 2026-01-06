# Engine Metrics

This document lists all OpenTelemetry metrics emitted by the TypeScript engine. Metrics are exported via OTLP/HTTP.

## Configuration

- `OTEL_METRICS_ENABLED` — set to `false` to disable metrics (default: enabled).
- `OTEL_EXPORTER_OTLP_ENDPOINT` — OTLP/HTTP metrics endpoint (default: `http://localhost:4318/v1/metrics`).
- `OTEL_METRIC_EXPORT_INTERVAL_MS` — export interval in milliseconds (default: `10000`).

## Metrics

### poker.api.requests (counter)

Count of HTTP API requests handled by the engine.

Attributes:

- `method` — HTTP method (e.g., `GET`, `POST`).
- `route` — normalized route (e.g., `POST /games/:id/deal`).
- `action` — logical action (e.g., `deal`, `add_player`).
- `status` — HTTP status code.

### poker.api.errors (counter)

Count of HTTP API error responses (status >= 400).

Attributes:

- `method`
- `route`
- `action`
- `status`

### poker.api.duration (histogram, ms)

Latency for handling HTTP API requests.

Attributes:

- `method`
- `route`
- `action`
- `status`

### poker.game.actions (counter)

Count of poker game actions executed by the engine.

Attributes:

- `action` — `create_game`, `start_game`, `list_games`, `add_player`, `join_player`, `get_player`, `deal`, `flop`, `turn`, `river`, `showdown`, `reset`, `show_game`, `player_action`.
- `outcome` — `success` or `error`.
- `stage` — resulting stage for deal-related actions (`preflop`, `flop`, `turn`, `river`, `showdown`, `waiting`), when available.
- `error_type` — `validation`, `auth`, or `exception` for failed actions, when available.
- `player_action` — action submitted by a player (e.g., `check`, `call`, `fold`, `bet`, `raise`), when available.

### poker.game.action.duration (histogram, ms)

Duration of poker game actions executed by the engine.

Attributes:

- `action`
- `outcome`
- `stage` (when available)
- `error_type` (when available)

### poker.auth.events (counter)

Count of authentication checks performed by the engine.

Attributes:

- `outcome` — `success` or `error`.
- `reason` — `missing_token` or `invalid_token` (errors only).
- `issuer` — token issuer when authentication succeeds.

### poker.auth.duration (histogram, ms)

Duration of authentication checks.

Attributes:

- `outcome`
- `reason` (errors only)
- `issuer` (success only)
