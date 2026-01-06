export type JsonObject = Record<string, unknown>;

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };
