import type { V6Plan } from "./types";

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

export function v6PlanTimeoutMs(): number {
  return envNumber("ROCKO_V6_PLAN_TIMEOUT_MS", 1_100, 400, 5_000);
}

export function v6ReviewTimeoutMs(): number {
  return envNumber("ROCKO_V6_REVIEW_TIMEOUT_MS", 800, 300, 4_000);
}

export function v6MaxTurns(): number {
  return envNumber("ROCKO_V6_MAX_TURNS", 3, 1, 6);
}

export function v6MaxTokens(plan: Pick<V6Plan, "format" | "deliverable">): number {
  const cap = envNumber("ROCKO_V6_MAX_TOKENS", 6_144, 512, 8_192);
  if (plan.format === "visual") return Math.min(1_536, cap);
  if (plan.format === "code" || plan.deliverable === "code") return Math.min(4_096, cap);
  if (plan.deliverable === "document") return Math.min(4_096, cap);
  return Math.min(2_560, cap);
}

export function v6ReviewMaxTokens(): number {
  return envNumber("ROCKO_V6_REVIEW_MAX_TOKENS", 1_024, 256, 2_048);
}

export function v6HistoryChars(): number {
  return envNumber("ROCKO_V6_HISTORY_CHARS", 12_000, 4_000, 48_000);
}

export function v6SearchWaitMs(): number {
  return envNumber("ROCKO_V6_SEARCH_WAIT_MS", 3_500, 500, 10_000);
}

export function v6SearchTimeoutMs(): number {
  return envNumber("ROCKO_V6_SEARCH_TIMEOUT_MS", 10_000, 1_000, 20_000);
}

export function v6PageFetchLimit(): number {
  return envNumber("ROCKO_V6_PAGE_FETCHES", 2, 0, 3);
}

export function v6PageFetchWaitMs(): number {
  return envNumber("ROCKO_V6_PAGE_FETCH_WAIT_MS", 1_800, 500, 5_000);
}

export function v6ToolRounds(): number {
  return envNumber("ROCKO_V6_TOOL_ROUNDS", 2, 1, 3);
}

export function v6SearchBudget(): number {
  return envNumber("ROCKO_V6_SEARCH_BUDGET", 1, 0, 3);
}

export function v6FetchBudget(): number {
  return envNumber("ROCKO_V6_FETCH_BUDGET", 2, 0, 3);
}

export function v6RouteTimeoutMs(): number {
  return envNumber("ROCKO_V6_ROUTE_TIMEOUT_MS", 90_000, 30_000, 300_000);
}

export function v6Thinking(plan: Pick<V6Plan, "task" | "format" | "deliverable" | "complexity">): boolean {
  const forced = (process.env.ROCKO_V6_THINKING ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(forced)) return true;
  if (["0", "false", "no", "off"].includes(forced)) return false;
  if (plan.format === "code" || plan.deliverable === "code") return true;
  if (plan.task === "research" || plan.task === "action") return true;
  if (plan.complexity === "high") return true;
  return plan.complexity === "medium" && plan.deliverable !== "message";
}

export function v6McpConnectWaitMs(): number {
  return envNumber("ROCKO_V6_MCP_WAIT_MS", 4_000, 500, 10_000);
}

export function v6ActionsPerRound(): number {
  return envNumber("ROCKO_V6_ACTIONS_PER_ROUND", 3, 1, 6);
}
