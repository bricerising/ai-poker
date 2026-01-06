import http from "node:http";
import { JsonObject, Result } from "./types";

export function sendJson(res: http.ServerResponse, status: number, payload: JsonObject): void {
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

export async function readJson(req: http.IncomingMessage): Promise<Result<JsonObject>> {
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

export function setCorsHeaders(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  corsOrigins: string[]
): void {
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

export function getRequestId(req: http.IncomingMessage): string | null {
  const header = req.headers["x-request-id"] ?? req.headers["x-correlation-id"];
  if (Array.isArray(header)) {
    return header[0] ?? null;
  }
  return typeof header === "string" ? header : null;
}
