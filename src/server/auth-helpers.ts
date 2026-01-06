import { GameRepository } from "../repository";
import { Result } from "./types";

export function getAuthSubject(payload: Record<string, unknown> | null): string | null {
  if (!payload) {
    return null;
  }
  const sub = payload.sub;
  return typeof sub === "string" ? sub : null;
}

export function getAuthDisplayName(payload: Record<string, unknown> | null): string {
  if (!payload) {
    return "";
  }
  const preferred = payload.preferred_username;
  const name = payload.name;
  if (typeof preferred === "string" && preferred) {
    return preferred;
  }
  if (typeof name === "string" && name) {
    return name;
  }
  return "";
}

export async function requireDealer(
  repository: GameRepository,
  gameId: number,
  payload: Record<string, unknown> | null
): Promise<Result<{ playerId: number }>> {
  const subject = getAuthSubject(payload);
  if (!subject) {
    return { ok: false, error: "Missing subject claim." };
  }
  const player = await repository.getPlayerByAuthSubject(gameId, subject);
  if (!player) {
    return { ok: false, error: "You are not seated in this game." };
  }
  const turnState = await repository.getTurnState(gameId);
  const dealerSeat = turnState.dealerSeat;
  if (!dealerSeat) {
    return { ok: false, error: "Game has not started yet." };
  }
  if (player.seat !== dealerSeat) {
    return { ok: false, error: `Only seat ${dealerSeat} can deal.` };
  }
  return { ok: true, value: { playerId: player.id } };
}

export async function isGameCreator(
  repository: GameRepository,
  gameId: number,
  payload: Record<string, unknown> | null
): Promise<boolean> {
  const subject = getAuthSubject(payload);
  if (!subject) {
    return false;
  }
  const creator = await repository.getGameCreator(gameId);
  return creator === subject;
}

export async function maskCardsForSubject(
  repository: GameRepository,
  gameId: number,
  subject: string | null,
  game: {
    players: Array<{ id: number; name: string; seat: number; cards: string[] | null }>;
    deckCount: number;
    community: string[];
    stage: string;
    currentTurnSeat: number | null;
    dealerSeat: number | null;
    smallBlindSeat: number | null;
    bigBlindSeat: number | null;
  }
) {
  if (!subject) {
    return game;
  }
  const player = await repository.getPlayerByAuthSubject(gameId, subject);
  if (!player) {
    return game;
  }
  return {
    ...game,
    players: game.players.map((entry) => ({
      ...entry,
      cards: entry.id === player.id ? entry.cards : null,
    })),
  };
}
