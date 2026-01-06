export function parseGameId(pathname: string): number | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 2 || parts[0] !== "games") {
    return null;
  }
  const id = Number(parts[1]);
  return Number.isFinite(id) ? id : null;
}

export function parsePlayerActionPath(
  pathname: string
): { gameId: number; playerId: number } | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 4 || parts[0] !== "games" || parts[2] !== "players") {
    return null;
  }
  const gameId = Number(parts[1]);
  const playerId = Number(parts[3]);
  if (!Number.isFinite(gameId) || !Number.isFinite(playerId)) {
    return null;
  }
  return { gameId, playerId };
}
