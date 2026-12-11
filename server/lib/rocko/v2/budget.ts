import type { AgentRoute } from "../shared/events";
import type { ChatTurnMessage } from "../shared/types";
import type { SkillSelection } from "./skills/types";

const DEFAULT_HISTORY_CHARS = 20_000;
const DEEP_HISTORY_CHARS = 32_000;
const MAX_MESSAGE_CHARS = 8_000;

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function trimHistory(messages: ChatTurnMessage[], deep: boolean): ChatTurnMessage[] {
  const budget = envNumber(
    "ROCKO_V2_HISTORY_CHARS",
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

export function maxTokensFor(selection: SkillSelection, route: AgentRoute): number {
  const fallback = selection.format === "visual" ? 1_400 : selection.primary.maxTokens;
  const base = route === "web" ? Math.max(fallback, 1_600) : fallback;
  const cap = envNumber("ROCKO_V2_MAX_TOKENS", 4_096, 256, 4_096);
  return Math.min(base, cap);
}

export function shouldThink(selection: SkillSelection): boolean {
  const forced = (process.env.ROCKO_V2_THINKING ?? "").trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(forced)) return false;
  if (["1", "true", "yes", "on"].includes(forced)) return true;
  return selection.primary.thinking === true;
}

export function searchBudgetFor(route: AgentRoute): number {
  if (route === "images") return 1;
  if (route === "web") return 2;
  return 0;
}

export function buildSearchQueries(
  message: string,
  selection: SkillSelection,
): string[] {
  const clean = message
    .replace(/https?:\/\/[^\s<>"']+/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
  const queries = new Set<string>([clean || selection.primary.label]);
  if (selection.primary.id === "research" || selection.primary.id === "dashboard") {
    queries.add(`${selection.primary.label} ${clean}`.slice(0, 220));
  }
  return [...queries].filter(Boolean).slice(0, 2);
}
