import { metrics } from "@opentelemetry/api";
import type { Counter, Histogram } from "@opentelemetry/api";
import { Resource } from "@opentelemetry/resources";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { SemanticResourceAttributes } from "@opentelemetry/semantic-conventions";

type MetricAttributes = Record<string, string | number | boolean>;

const SERVICE_NAME = "ai-poker-engine";
const DEFAULT_EXPORT_INTERVAL_MS = 10000;
const DEFAULT_ENDPOINT = "http://localhost:4318/v1/metrics";

let requestCounter: Counter | undefined;
let errorCounter: Counter | undefined;
let actionCounter: Counter | undefined;
let requestDuration: Histogram | undefined;
let actionDuration: Histogram | undefined;
let meterProvider: MeterProvider | null = null;
let authCounter: Counter | undefined;
let authDuration: Histogram | undefined;

export function initTelemetry(): void {
  const enabled = process.env.OTEL_METRICS_ENABLED !== "false";
  if (!enabled) {
    return;
  }

  const endpoint = resolveEndpoint();
  const exportIntervalMillis = resolveExportInterval();

  const exporter = new OTLPMetricExporter({ url: endpoint });
  const reader = new PeriodicExportingMetricReader({
    exporter,
    exportIntervalMillis,
  });

  const provider = new MeterProvider({
    resource: new Resource({
      [SemanticResourceAttributes.SERVICE_NAME]: SERVICE_NAME,
    }),
  });

  provider.addMetricReader(reader);
  metrics.setGlobalMeterProvider(provider);
  meterProvider = provider;

  const meter = metrics.getMeter(SERVICE_NAME);
  requestCounter = meter.createCounter("poker.api.requests", {
    description: "Count of HTTP API requests handled by the poker engine.",
  });
  errorCounter = meter.createCounter("poker.api.errors", {
    description: "Count of HTTP API errors returned by the poker engine.",
  });
  requestDuration = meter.createHistogram("poker.api.duration", {
    description: "Duration of HTTP API requests in milliseconds.",
    unit: "ms",
  });
  actionCounter = meter.createCounter("poker.game.actions", {
    description: "Count of poker game actions executed by the engine.",
  });
  actionDuration = meter.createHistogram("poker.game.action.duration", {
    description: "Duration of poker game actions in milliseconds.",
    unit: "ms",
  });
  authCounter = meter.createCounter("poker.auth.events", {
    description: "Count of authentication checks performed by the engine.",
  });
  authDuration = meter.createHistogram("poker.auth.duration", {
    description: "Duration of authentication checks in milliseconds.",
    unit: "ms",
  });
}

export const telemetry = {
  recordRequest: (attributes: MetricAttributes, durationMs: number, status: number) => {
    if (!requestCounter || !requestDuration || !errorCounter) {
      return;
    }
    requestCounter.add(1, attributes);
    requestDuration.record(durationMs, attributes);
    if (status >= 400) {
      errorCounter.add(1, attributes);
    }
  },
  recordAction: (attributes: MetricAttributes, durationMs: number) => {
    if (!actionCounter || !actionDuration) {
      return;
    }
    actionCounter.add(1, attributes);
    actionDuration.record(durationMs, attributes);
  },
  recordAuth: (attributes: MetricAttributes, durationMs: number) => {
    if (!authCounter || !authDuration) {
      return;
    }
    authCounter.add(1, attributes);
    authDuration.record(durationMs, attributes);
  },
};

export async function shutdownTelemetry(): Promise<void> {
  if (!meterProvider) {
    return;
  }
  await meterProvider.shutdown();
  meterProvider = null;
}

function resolveExportInterval(): number {
  const raw = process.env.OTEL_METRIC_EXPORT_INTERVAL_MS;
  if (!raw) {
    return DEFAULT_EXPORT_INTERVAL_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_EXPORT_INTERVAL_MS;
  }
  return parsed;
}

function resolveEndpoint(): string {
  const raw = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!raw) {
    return DEFAULT_ENDPOINT;
  }
  return raw;
}
