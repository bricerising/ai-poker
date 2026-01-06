export type GameStage = "waiting" | "preflop" | "flop" | "turn" | "river" | "showdown";

export type PlayerState = {
  id: number;
  name: string;
  seat: number;
  cards: string[] | null;
  chips: number;
  currentBet: number;
  status: "active" | "folded";
};

export type GameState = {
  players: PlayerState[];
  deckCount: number;
  community: string[];
  stage: GameStage;
  currentTurnSeat: number | null;
  dealerSeat: number | null;
  smallBlindSeat: number | null;
  bigBlindSeat: number | null;
  pot: number;
  currentBet: number;
  minRaise: number;
  lastAggressorSeat: number | null;
  lastWinners: number[];
  handId: number;
  isCreator: boolean;
};

type ApiResult<T> = { ok: true; value: T } | { ok: false; error: string };

const DEFAULT_BASE_URL = "http://127.0.0.1:3000";
let accessToken: string | null = null;

function getBaseUrl(): string {
  return import.meta.env.VITE_API_BASE_URL ?? DEFAULT_BASE_URL;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    const response = await fetch(`${getBaseUrl()}${path}`, {
      ...init,
      headers,
    });
    const payload = (await response.json()) as { ok: boolean; error?: string } & T;
    if (!response.ok || payload.ok === false) {
      return { ok: false, error: payload.error ?? "Request failed." };
    }
    return { ok: true, value: payload as T };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Request failed.";
    return { ok: false, error: message };
  }
}

export async function getGame(gameId: number): Promise<ApiResult<{ game: GameState }>> {
  return requestJson<{ game: GameState }>(`/games/${gameId}`);
}

export async function getCurrentPlayer(
  gameId: number
): Promise<ApiResult<{ player: { id: number; name: string; seat: number } }>> {
  return requestJson<{ player: { id: number; name: string; seat: number } }>(
    `/games/${gameId}/players/me`
  );
}

export async function createGame(): Promise<ApiResult<{ gameId: number }>> {
  return requestJson<{ gameId: number }>("/games", { method: "POST" });
}

export async function startGame(gameId: number): Promise<ApiResult<{ turnState: unknown }>> {
  return requestJson<{ turnState: unknown }>(`/games/${gameId}/start`, { method: "POST" });
}

export async function addPlayer(
  gameId: number,
  name: string,
  seat?: number
): Promise<ApiResult<{ playerId: number }>> {
  return requestJson<{ playerId: number }>(`/games/${gameId}/players/me`, {
    method: "POST",
    body: JSON.stringify({ name, seat }),
  });
}

export async function recordAction(
  gameId: number,
  playerId: number,
  action: string,
  amount?: number
): Promise<ApiResult<Record<string, never>>> {
  return requestJson<Record<string, never>>(`/games/${gameId}/players/${playerId}/action`, {
    method: "POST",
    body: JSON.stringify({ action, amount }),
  });
}

export async function deal(gameId: number): Promise<ApiResult<{ hands: Record<string, string[]> }>> {
  return requestJson<{ hands: Record<string, string[]> }>(`/games/${gameId}/deal`, {
    method: "POST",
  });
}

export async function flop(gameId: number): Promise<ApiResult<{ community: string[] }>> {
  return requestJson<{ community: string[] }>(`/games/${gameId}/flop`, { method: "POST" });
}

export async function turn(gameId: number): Promise<ApiResult<{ community: string[] }>> {
  return requestJson<{ community: string[] }>(`/games/${gameId}/turn`, { method: "POST" });
}

export async function river(gameId: number): Promise<ApiResult<{ community: string[] }>> {
  return requestJson<{ community: string[] }>(`/games/${gameId}/river`, { method: "POST" });
}

export async function showdown(gameId: number): Promise<ApiResult<Record<string, never>>> {
  return requestJson<Record<string, never>>(`/games/${gameId}/showdown`, { method: "POST" });
}

export async function reset(gameId: number): Promise<ApiResult<Record<string, never>>> {
  return requestJson<Record<string, never>>(`/games/${gameId}/reset`, { method: "POST" });
}
