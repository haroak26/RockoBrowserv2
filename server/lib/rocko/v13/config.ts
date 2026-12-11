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

/** Whole-route deadline for a v13 turn. */
export function v13RouteTimeoutMs(): number {
  return envNumber("ROCKO_V13_ROUTE_TIMEOUT_MS", 600_000, 30_000, 900_000);
}

export function v13Model(): string {
  return envText("ROCKO_V13_MODEL") || "zai-glm-5-3-flash";
}

export function v13FallbackModel(): string {
  return envText("ROCKO_V13_FALLBACK_MODEL") || "lfm2.5-24b-a2b";
}

export function v13HistoryChars(): number {
  return envNumber("ROCKO_V13_HISTORY_CHARS", 12_000, 1_000, 32_000);
}

/** One round is one streamed model completion inside the tool loop. */
export function v13MaxRounds(): number {
  return envNumber("ROCKO_V13_MAX_ROUNDS", 10, 2, 24);
}

export function v13SearchBudget(): number {
  return envNumber("ROCKO_V13_SEARCH_BUDGET", 6, 1, 10);
}

export function v13PageBudget(): number {
  return envNumber("ROCKO_V13_PAGE_BUDGET", 6, 1, 12);
}

export function v13ToolBudget(): number {
  return envNumber("ROCKO_V13_TOOL_BUDGET", 24, 1, 40);
}

export function v13DirectMaxTokens(): number {
  return envNumber("ROCKO_V13_DIRECT_MAX_TOKENS", 4_000, 512, 8_192);
}

export function v13AnswerMaxTokens(): number {
  return envNumber("ROCKO_V13_ANSWER_MAX_TOKENS", 8_000, 512, 8_192);
}

export function v13Temperature(): number {
  const parsed = Number.parseFloat(envText("ROCKO_V13_TEMPERATURE"));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.35;
}

/**
 * Raw provider reasoning is off by default: the visible trace is the
 * commentary and the tool rows, not a stream of hidden analysis. Set
 * ROCKO_V13_REASONING=high only when tuning a reasoning model.
 */
export function v13ReasoningEffort(): "none" | "high" {
  const value = envText("ROCKO_V13_REASONING").toLowerCase();
  return ["high", "1", "true", "yes", "on"].includes(value) ? "high" : "none";
}

/** Show provider reasoning deltas in the trace when reasoning is enabled. */
export function v13ShowReasoning(): boolean {
  return envFlag("ROCKO_V13_SHOW_REASONING", false);
}

export function v13DecisionsEnabled(): boolean {
  return envFlag("ROCKO_V13_DECISIONS", true);
}

/** Batched route + tool-need + MCP decision. */
export function v13PreflightEnabled(): boolean {
  return envFlag("ROCKO_V13_PREFLIGHT", true);
}

/** Batched preflight deadline; it answers more questions than a route call. */
export function v13PreflightTimeoutMs(): number {
  return envNumber("ROCKO_V13_PREFLIGHT_TIMEOUT_MS", 1_800, 400, 6_000);
}

/** Expose only the tool categories the turn can use. */
export function v13ToolGatingEnabled(): boolean {
  return envFlag("ROCKO_V13_TOOL_GATING", true);
}

/**
 * GreenPT Honey final-answer compression. Off by default: the 18-case A/B
 * cut output tokens ~26% but raised total tokens and cost because Rocko's
 * prompt and tool context dominate short/medium answers.
 */
export function v13HoneyEnabled(): boolean {
  return envFlag("ROCKO_V13_HONEY", false);
}

/** Short deadline for the one optional route decision on ambiguous turns. */
export function v13DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V13_DECISION_TIMEOUT_MS", 1_200, 300, 5_000);
}

/** Tiny Mistral call that extracts the task ledger before work starts. */
export function v13BriefTimeoutMs(): number {
  return envNumber("ROCKO_V13_BRIEF_TIMEOUT_MS", 2_500, 300, 10_000);
}

/** Final completeness check for multi-part work. */
export function v13CompletenessTimeoutMs(): number {
  return envNumber("ROCKO_V13_COMPLETENESS_TIMEOUT_MS", 1_500, 300, 8_000);
}

export function v13CompletenessEnabled(): boolean {
  return envFlag("ROCKO_V13_COMPLETENESS", true);
}

export function v13McpSelectTimeoutMs(): number {
  return envNumber("ROCKO_V13_MCP_SELECT_TIMEOUT_MS", 1_200, 600, 5_000);
}

export function v13Debug(): boolean {
  return Boolean(envText("ROCKO_V13_DEBUG"));
}
