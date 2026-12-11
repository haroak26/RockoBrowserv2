import type { ChatTurnMessage } from "../shared/types";
import type { V4Plan } from "./types";

const DEFAULT_HISTORY_CHARS = 12_000;
const DEEP_HISTORY_CHARS = 24_000;
const MAX_MESSAGE_CHARS = 8_000;

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function v4History(
  messages: ChatTurnMessage[],
  deep: boolean,
): ChatTurnMessage[] {
  const budget = envNumber(
    "ROCKO_V4_HISTORY_CHARS",
    deep ? DEEP_HISTORY_CHARS : DEFAULT_HISTORY_CHARS,
    4_000,
    48_000,
  );
  const kept: ChatTurnMessage[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0 && used < budget; index -= 1) {
    const message = messages[index];
    const remaining = budget - used;
    const content = message.content.slice(0, Math.min(MAX_MESSAGE_CHARS, remaining));
    if (!content.trim()) continue;
    kept.unshift({ role: message.role, content });
    used += content.length;
  }
  return kept;
}

export function v4MaxTokens(plan: Pick<V4Plan, "lane" | "format" | "deliverable">): number {
  const cap = envNumber("ROCKO_V4_MAX_TOKENS", 6_144, 512, 8_192);
  if (plan.format === "visual") return Math.min(1_536, cap);
  if (plan.format === "code" || plan.deliverable === "code") return Math.min(4_096, cap);
  if (plan.lane === "research") return Math.min(6_144, cap);
  if (plan.deliverable === "document") return Math.min(4_096, cap);
  return Math.min(2_048, cap);
}

export function v4Thinking(
  plan: Pick<V4Plan, "complexity" | "format" | "lane" | "deliverable">,
): boolean {
  const forced = (process.env.ROCKO_V4_THINKING ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(forced)) return true;
  if (["0", "false", "no", "off"].includes(forced)) return false;
  if (plan.lane === "research") return true;
  if (plan.format === "code" || plan.deliverable === "code") {
    return plan.complexity !== "low";
  }
  if (
    ["document", "plan", "slides", "spreadsheet"].includes(plan.deliverable) &&
    plan.complexity === "high"
  ) {
    return true;
  }
  return false;
}

export function v4ArbiterTimeout(): number {
  return envNumber("ROCKO_V4_ARBITER_TIMEOUT_MS", 900, 300, 5_000);
}

export function v4SearchWaitMs(): number {
  return envNumber("ROCKO_V4_SEARCH_WAIT_MS", 4_500, 500, 10_000);
}

export function v4SearchTimeoutMs(): number {
  return envNumber("ROCKO_V4_SEARCH_TIMEOUT_MS", 10_000, 1_000, 20_000);
}

export function v4ToolRounds(): number {
  return envNumber("ROCKO_V4_TOOL_ROUNDS", 2, 1, 3);
}

export function v4PageFetchLimit(): number {
  return envNumber("ROCKO_V4_PAGE_FETCHES", 2, 0, 3);
}
