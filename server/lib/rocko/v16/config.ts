import { isMistralConfigured } from "../../liquid";
import type { V16ReasoningEffort } from "@shared/rocko-v16/events";

function envText(name: string): string {
  return (process.env[name] ?? "").trim();
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(envText(name), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envFloat(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseFloat(envText(name));
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envFlag(name: string, fallback: boolean): boolean {
  const value = envText(name).toLowerCase();
  if (!value) return fallback;
  return !["0", "false", "no", "off"].includes(value);
}

function effort(value: string, fallback: V16ReasoningEffort): V16ReasoningEffort {
  const clean = value.toLowerCase();
  if (clean === "medium") return "high";
  if (clean === "none" || clean === "low" || clean === "high" || clean === "max") {
    return clean;
  }
  return fallback;
}

export const V16_PRIMARY_MODEL = "deepseek-v4-1-flash-1017";
export const V16_FALLBACK_MODEL = "mistral-medium-3-5";

export function v16RouteTimeoutMs(): number {
  return envNumber("ROCKO_V16_ROUTE_TIMEOUT_MS", 600_000, 30_000, 900_000);
}

export function v16Model(): string {
  return envText("ROCKO_V16_MODEL") || V16_PRIMARY_MODEL;
}

export function v16FallbackModel(): string {
  return envText("ROCKO_V16_FALLBACK_MODEL") || V16_FALLBACK_MODEL;
}

export function v16DirectReasoning(): V16ReasoningEffort {
  return effort(envText("ROCKO_V16_DIRECT_REASONING"), "none");
}

export function v16PlanReasoning(): V16ReasoningEffort {
  return effort(envText("ROCKO_V16_PLAN_REASONING"), "low");
}

export function v16WorkReasoning(): V16ReasoningEffort {
  return effort(envText("ROCKO_V16_WORK_REASONING"), "high");
}

export function v16AnswerReasoning(): V16ReasoningEffort {
  return effort(envText("ROCKO_V16_ANSWER_REASONING"), "low");
}

export function v16DeepReasoning(): V16ReasoningEffort {
  return effort(envText("ROCKO_V16_DEEP_REASONING"), "max");
}

export function v16MaxOutputTokens(): number {
  return envNumber("ROCKO_V16_MAX_OUTPUT_TOKENS", 16_000, 1_024, 128_000);
}

export function v16DirectMaxTokens(): number {
  return envNumber("ROCKO_V16_DIRECT_MAX_TOKENS", 8_000, 512, 32_000);
}

export function v16HistoryChars(): number {
  return envNumber("ROCKO_V16_HISTORY_CHARS", 24_000, 2_000, 120_000);
}

export function v16ToolShortlist(): number {
  return envNumber("ROCKO_V16_TOOL_SHORTLIST", 16, 4, 48);
}

export function v16ToolBudget(): number {
  return envNumber("ROCKO_V16_TOOL_BUDGET", 24, 1, 64);
}

export function v16TaskMaxTasks(): number {
  return envNumber("ROCKO_V16_TASK_MAX_TASKS", 8, 1, 12);
}

export function v16TaskMaxSteps(): number {
  return envNumber("ROCKO_V16_TASK_MAX_STEPS", 12, 1, 32);
}

export function v16TaskMaxRounds(): number {
  return envNumber("ROCKO_V16_TASK_MAX_ROUNDS", 8, 1, 24);
}

export function v16TaskNudges(): number {
  return envNumber("ROCKO_V16_TASK_NUDGES", 2, 0, 4);
}

export function v16CommentaryMaxChars(): number {
  return envNumber("ROCKO_V16_COMMENTARY_MAX_CHARS", 600, 120, 2_000);
}

export function v16TaskAddEnabled(): boolean {
  return envFlag("ROCKO_V16_TASK_ADD", true);
}

export function v16TemperatureWork(): number {
  return envFloat("ROCKO_V16_TEMPERATURE_WORK", 0.2, 0, 1);
}

export function v16TemperatureAnswer(): number {
  return envFloat("ROCKO_V16_TEMPERATURE_ANSWER", 0.6, 0, 1);
}

export function v16Debug(): boolean {
  return envFlag("ROCKO_V16_DEBUG", false);
}

export function v16Configured(): boolean {
  return isMistralConfigured();
}

/**
 * DeepSeek accepts none/low/high/max. `medium` is rejected, so it maps to
 * `high`. Mistral Medium has a narrower ladder; clamp to its nearest level.
 */
export function mapReasoningEffort(
  model: string,
  requested: V16ReasoningEffort | "medium" | undefined,
): V16ReasoningEffort | undefined {
  if (!requested) return undefined;
  const name = model.toLowerCase();
  const normalized: V16ReasoningEffort =
    requested === "medium" ? "high" : requested;
  if (name.includes("deepseek")) {
    return normalized;
  }
  if (/mistral-medium|mistral-large|magistral/.test(name)) {
    if (normalized === "max") return "high";
    if (normalized === "none") return "low";
    return normalized;
  }
  return normalized;
}
