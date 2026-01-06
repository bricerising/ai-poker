import http from "node:http";
import { resolveIssuer, verifyAccessToken } from "../auth";
import { telemetry } from "../telemetry";
import { Result } from "./types";
import { elapsedMs } from "./utils";

export async function authenticateRequest(
  req: http.IncomingMessage
): Promise<Result<Record<string, unknown>>> {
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

export async function authenticateStreamSubject(
  url: URL,
  authEnabled: boolean
): Promise<string | null> {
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
