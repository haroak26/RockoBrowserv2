import type { AgentRoute } from "../shared/events";
import type { ChatTurnMessage } from "../shared/types";
import type { V3Skill } from "./skills";
import type { TaskAgentData } from "./triage";

const DEFAULT_HISTORY_CHARS = 24_000;
const DEEP_HISTORY_CHARS = 40_000;
const MAX_MESSAGE_CHARS = 8_000;
const DEFAULT_MAX_TOKENS = 8_192;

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

export function v3History(
  messages: ChatTurnMessage[],
  deep: boolean,
): ChatTurnMessage[] {
  const budget = envNumber(
    "ROCKO_V3_HISTORY_CHARS",
    deep ? DEEP_HISTORY_CHARS : DEFAULT_HISTORY_CHARS,
    8_000,
    64_000,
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

export function v3MaxTokens(format: "markdown" | "code" | "visual"): number {
  const cap = envNumber(
    "ROCKO_V3_MAX_TOKENS",
    DEFAULT_MAX_TOKENS,
    1_024,
    16_384,
  );
  return format === "visual" ? Math.min(3_072, cap) : cap;
}

export function v3Thinking(
  task: TaskAgentData,
  skill: V3Skill,
  format: "markdown" | "code" | "visual",
): boolean {
  const forced = (process.env.ROCKO_V3_THINKING ?? "").trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(forced)) return false;
  if (["1", "true", "yes", "on"].includes(forced)) return true;
  if (format === "code") return true;
  if (task.complexity.id === "high") return true;
  if (skill.category === "technical" || skill.category === "research") return true;
  if (task.delivery.id === "message" || task.delivery.id === "answer") {
    return false;
  }
  return task.thinking || task.complexity.id !== "low";
}

export function v3SearchBudget(route: AgentRoute, depth: number): number {
  if (route === "images") return Math.min(3, Math.max(1, depth));
  if (route === "web") return Math.min(6, Math.max(2, depth * 2));
  return 0;
}

export function v3ResearchRounds(): number {
  return envNumber("ROCKO_V3_RESEARCH_ROUNDS", 2, 1, 4);
}

export function v3VerificationEnabled(): boolean {
  return envFlag("ROCKO_V3_VERIFY", true);
}

