import type { V7Layout, V7TaskProfile } from "./types";

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envFlag(name: string, fallback: boolean): boolean {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (["0", "false", "no", "off"].includes(value)) return false;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  return fallback;
}

export function v7PlanTimeoutMs(): number {
  return envNumber("ROCKO_V7_PLAN_TIMEOUT_MS", 1_400, 400, 6_000);
}

export function v7VerifyTimeoutMs(): number {
  return envNumber("ROCKO_V7_VERIFY_TIMEOUT_MS", 1_500, 300, 6_000);
}

export function v7MaxTurns(): number {
  return envNumber("ROCKO_V7_MAX_TURNS", 1, 1, 3);
}

export function v7MaxTokens(profile: Pick<V7TaskProfile, "maxTokens" | "layout">): number {
  const cap = envNumber("ROCKO_V7_MAX_TOKENS", 6_144, 512, 8_192);
  return Math.min(cap, profile.maxTokens);
}

export function v7HistoryChars(): number {
  return envNumber("ROCKO_V7_HISTORY_CHARS", 12_000, 4_000, 48_000);
}

export function v7SearchWaitMs(): number {
  return envNumber("ROCKO_V7_SEARCH_WAIT_MS", 3_500, 500, 10_000);
}

export function v7SearchTimeoutMs(): number {
  return envNumber("ROCKO_V7_SEARCH_TIMEOUT_MS", 10_000, 1_000, 20_000);
}

export function v7PageFetchLimit(): number {
  return envNumber("ROCKO_V7_PAGE_FETCHES", 2, 0, 3);
}

export function v7PageFetchWaitMs(): number {
  return envNumber("ROCKO_V7_PAGE_FETCH_WAIT_MS", 1_800, 500, 5_000);
}

export function v7ToolRounds(): number {
  return envNumber("ROCKO_V7_TOOL_ROUNDS", 2, 1, 3);
}

export function v7SearchBudget(): number {
  return envNumber("ROCKO_V7_SEARCH_BUDGET", 1, 0, 3);
}

export function v7FetchBudget(): number {
  return envNumber("ROCKO_V7_FETCH_BUDGET", 2, 0, 3);
}

export function v7RouteTimeoutMs(): number {
  return envNumber("ROCKO_V7_ROUTE_TIMEOUT_MS", 120_000, 30_000, 300_000);
}

export function v7McpConnectWaitMs(): number {
  return envNumber("ROCKO_V7_MCP_WAIT_MS", 4_000, 500, 10_000);
}

export function v7ActionsPerRound(): number {
  return envNumber("ROCKO_V7_ACTIONS_PER_ROUND", 3, 1, 6);
}

export function v7RepairMaxTokens(): number {
  return envNumber("ROCKO_V7_REPAIR_MAX_TOKENS", 4_096, 512, 8_192);
}

export function v7MaxClaims(): number {
  return envNumber("ROCKO_V7_MAX_CLAIMS", 8, 0, 24);
}

export function v7VerificationEnabled(): boolean {
  return envFlag("ROCKO_V7_VERIFY", true);
}

export function v7Thinking(
  profile: Pick<V7TaskProfile, "id" | "thinking" | "layout">,
  effort: number,
  message = "",
): boolean {
  const forced = (process.env.ROCKO_V7_THINKING ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(forced)) return true;
  if (["0", "false", "no", "off"].includes(forced)) return false;

  const light = new Set(["normal", "explain", "transform", "message"]);
  if (light.has(profile.id)) return false;

  const heavy = new Set([
    "code",
    "research",
    "current_events",
    "fact_check",
    "fact_file",
    "action",
  ]);
  const words = message.trim() ? message.trim().split(/\s+/).length : 0;
  if (words > 0 && words < 150 && !heavy.has(profile.id)) return false;

  if (profile.thinking) return true;
  if (profile.layout === "code") return true;
  return effort >= 1.8;
}

export function layoutMaxTokens(layout: V7Layout): number {
  if (layout === "visual") return 1_536;
  if (layout === "code") return 4_096;
  if (layout === "fact_file" || layout === "brief") return 4_096;
  return 2_560;
}
