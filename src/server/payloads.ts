import { isRecord } from "./utils";

export type AddPlayerPayload = {
  name: string;
  seat?: number;
};

export type PlayerActionPayload = {
  action: "check" | "call" | "fold";
};

export function parseAddPlayerPayload(value: unknown): AddPlayerPayload | null {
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

export function parseJoinPayload(value: unknown, fallbackName: string): AddPlayerPayload | null {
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

export function parsePlayerAction(value: unknown): PlayerActionPayload | null {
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
  return { action: action as PlayerActionPayload["action"] };
}
