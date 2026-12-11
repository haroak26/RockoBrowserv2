import path from "node:path";

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

/** Whole-route deadline for the v9 harness subprocess. */
export function v9RouteTimeoutMs(): number {
  return envNumber("ROCKO_V9_ROUTE_TIMEOUT_MS", 240_000, 30_000, 600_000);
}

/** Prior-turn conversation budget folded into the harness prompt. */
export function v9HistoryChars(): number {
  return envNumber("ROCKO_V9_HISTORY_CHARS", 6_000, 1_000, 24_000);
}

/** Directory holding the Python harness (rocko.py and skills/). */
export function v9HarnessDir(): string {
  const value = (process.env.ROCKO_V9_DIR ?? "").trim();
  return path.resolve(value || path.join(process.cwd(), "rocko-v9"));
}

/** Python executable; overridable for alternate deployments and tests. */
export function v9Python(): string {
  return (process.env.ROCKO_PYTHON ?? "").trim() || "python3";
}
