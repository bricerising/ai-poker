export function elapsedMs(start: bigint): number {
  const diff = process.hrtime.bigint() - start;
  return Number(diff) / 1_000_000;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
