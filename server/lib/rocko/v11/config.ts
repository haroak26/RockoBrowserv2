function envText(name: string): string {
  return (process.env[name] ?? "").trim();
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(envText(name), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envFlag(name: string, fallback: boolean): boolean {
  const value = envText(name).toLowerCase();
  if (!value) return fallback;
  return !["0", "false", "no", "off"].includes(value);
}

/** Whole-route deadline for a v11 turn. */
export function v11RouteTimeoutMs(): number {
  return envNumber("ROCKO_V11_ROUTE_TIMEOUT_MS", 240_000, 30_000, 600_000);
}

/** Writer model. Mistral Small 4 by default, pinned by version. */
export function v11Model(): string {
  return envText("ROCKO_V11_MODEL") || "mistral-small-2603";
}

/** Liquid writer used when the primary Mistral writer fails a turn. */
export function v11FallbackModel(): string {
  return envText("ROCKO_V11_FALLBACK_MODEL") || "lfm2.5-24b-a2b";
}

/** Prior-turn conversation budget folded into the prompt. */
export function v11HistoryChars(): number {
  return envNumber("ROCKO_V11_HISTORY_CHARS", 8_000, 1_000, 32_000);
}

/** Model rounds (one round = one streaming completion). */
export function v11MaxTurns(): number {
  return envNumber("ROCKO_V11_MAX_TURNS", 12, 2, 24);
}

export function v11SearchBudget(): number {
  return envNumber("ROCKO_V11_SEARCH_BUDGET", 4, 1, 8);
}

export function v11PageBudget(): number {
  return envNumber("ROCKO_V11_PAGE_BUDGET", 5, 1, 10);
}

export function v11ToolBudget(): number {
  return envNumber("ROCKO_V11_TOOL_BUDGET", 14, 1, 32);
}

export function v11DirectMaxTokens(): number {
  return envNumber("ROCKO_V11_DIRECT_MAX_TOKENS", 4_000, 512, 8_192);
}

export function v11AnswerMaxTokens(): number {
  return envNumber("ROCKO_V11_ANSWER_MAX_TOKENS", 6_000, 512, 8_192);
}

export function v11Temperature(): number {
  const parsed = Number.parseFloat(envText("ROCKO_V11_TEMPERATURE"));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.35;
}

/**
 * Native Mistral reasoning for agentic rounds. "high" streams a real chain
 * of thought between commentary and tool calls; set ROCKO_V11_REASONING=none
 * to answer without it.
 */
export function v11ReasoningEffort(): "none" | "high" {
  const value = envText("ROCKO_V11_REASONING").toLowerCase();
  return ["0", "off", "false", "no", "none"].includes(value) ? "none" : "high";
}

/** Liquid decision budget for route and completeness checks. */
export function v11DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V11_DECISION_TIMEOUT_MS", 1_500, 300, 8_000);
}

/** Tiny Mistral call that extracts tasks and typo corrections. */
export function v11BriefTimeoutMs(): number {
  return envNumber("ROCKO_V11_BRIEF_TIMEOUT_MS", 2_500, 300, 10_000);
}

export function v11DecisionsEnabled(): boolean {
  return envFlag("ROCKO_V11_DECISIONS", true);
}

/** Test/ops override: "direct" or "agentic" skips the route decision. */
export function v11ModeOverride(): "direct" | "agentic" | null {
  const value = envText("ROCKO_V11_MODE").toLowerCase();
  return value === "direct" || value === "agentic" ? value : null;
}

export function v11DepthOverride(): "concise" | "thorough" | null {
  const value = envText("ROCKO_V11_DEPTH").toLowerCase();
  return value === "concise" || value === "thorough" ? value : null;
}

/** Expose planned (not-yet-live) tool categories to the model. */
export function v11PlannedTools(): boolean {
  return envFlag("ROCKO_V11_PLANNED_TOOLS", true);
}

export function v11Debug(): boolean {
  return Boolean(envText("ROCKO_V11_DEBUG"));
}
