import path from "node:path";

function envText(name: string): string {
  return (process.env[name] ?? "").trim();
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(envText(name), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

/** Whole-route deadline for the v10 Claude Agent SDK run. */
export function v10RouteTimeoutMs(): number {
  return envNumber("ROCKO_V10_ROUTE_TIMEOUT_MS", 240_000, 30_000, 600_000);
}

/** Prior-turn conversation budget folded into the agent prompt. */
export function v10HistoryChars(): number {
  return envNumber("ROCKO_V10_HISTORY_CHARS", 6_000, 1_000, 24_000);
}

/** Directory holding the v10 SDK runner. */
export function v10RunnerDir(): string {
  const value = envText("ROCKO_V10_DIR");
  return path.resolve(value || path.join(process.cwd(), "rocko-v10"));
}

/** Runner entrypoint; tests point this at a fake JSONL script. */
export function v10RunnerPath(): string {
  const value = envText("ROCKO_V10_RUNNER");
  return value ? path.resolve(value) : path.join(v10RunnerDir(), "rocko.mjs");
}

/** Node executable used to spawn the runner. */
export function v10Node(): string {
  return envText("ROCKO_V10_NODE") || process.execPath;
}

export function v10Model(): string {
  return envText("ROCKO_V10_MODEL") || "mistral-small-2603";
}

export function v10MaxTurns(): number {
  return envNumber("ROCKO_V10_MAX_TURNS", 10, 1, 16);
}

/** Fast d1 mode gate; only ambiguous turns reach it. */
export function v10DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V10_DECISION_TIMEOUT_MS", 1_500, 300, 8_000);
}

export function v10DirectMaxTokens(): number {
  return envNumber("ROCKO_V10_DIRECT_MAX_TOKENS", 2_000, 256, 8_192);
}

/** Test/ops override: "direct" or "agentic" skips the d1 mode gate. */
export function v10ModeOverride(): "direct" | "agentic" | null {
  const value = envText("ROCKO_V10_MODE").toLowerCase();
  return value === "direct" || value === "agentic" ? value : null;
}
