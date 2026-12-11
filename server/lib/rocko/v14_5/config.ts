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

export function v14_5RouteTimeoutMs(): number {
  return envNumber("ROCKO_V14_5_ROUTE_TIMEOUT_MS", 600_000, 30_000, 900_000);
}

export function v14_5Model(): string {
  return envText("ROCKO_V14_5_MODEL") || "mistral-small-2603";
}

export function v14_5FallbackModel(): string {
  return envText("ROCKO_V14_5_FALLBACK_MODEL") || "liquid/lfm2.5-24b-a2b";
}

export function v14_5HistoryChars(): number {
  return envNumber("ROCKO_V14_5_HISTORY_CHARS", 10_000, 1_000, 32_000);
}

export function v14_5MaxRounds(): number {
  return envNumber("ROCKO_V14_5_MAX_ROUNDS", 8, 2, 20);
}

export function v14_5SearchBudget(): number {
  return envNumber("ROCKO_V14_5_SEARCH_BUDGET", 6, 1, 10);
}

export function v14_5PageBudget(): number {
  return envNumber("ROCKO_V14_5_PAGE_BUDGET", 6, 1, 12);
}

export function v14_5ToolBudget(): number {
  return envNumber("ROCKO_V14_5_TOOL_BUDGET", 24, 1, 40);
}

export function v14_5DirectMaxTokens(): number {
  return envNumber("ROCKO_V14_5_DIRECT_MAX_TOKENS", 4_000, 512, 8_192);
}

export function v14_5AnswerMaxTokens(): number {
  return envNumber("ROCKO_V14_5_ANSWER_MAX_TOKENS", 8_000, 512, 8_192);
}

export function v14_5Temperature(): number {
  const parsed = Number.parseFloat(envText("ROCKO_V14_5_TEMPERATURE"));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.3;
}

export function v14_5ReasoningEffort(): "none" | "high" {
  const value = envText("ROCKO_V14_5_REASONING").toLowerCase();
  return ["high", "1", "true", "yes", "on"].includes(value) ? "high" : "none";
}

export function v14_5ShowReasoning(): boolean {
  return envFlag("ROCKO_V14_5_SHOW_REASONING", false);
}

export function v14_5DecisionsEnabled(): boolean {
  return envFlag("ROCKO_V14_5_DECISIONS", true);
}

export function v14_5PreflightEnabled(): boolean {
  return envFlag("ROCKO_V14_5_PREFLIGHT", true);
}

export function v14_5PreflightTimeoutMs(): number {
  return envNumber("ROCKO_V14_5_PREFLIGHT_TIMEOUT_MS", 900, 300, 4_000);
}

export function v14_5DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V14_5_DECISION_TIMEOUT_MS", 900, 250, 4_000);
}

export function v14_5BriefTimeoutMs(): number {
  return envNumber("ROCKO_V14_5_BRIEF_TIMEOUT_MS", 2_000, 300, 8_000);
}

export function v14_5ToolGatingEnabled(): boolean {
  return envFlag("ROCKO_V14_5_TOOL_GATING", true);
}

export function v14_5McpSelectTimeoutMs(): number {
  return envNumber("ROCKO_V14_5_MCP_SELECT_TIMEOUT_MS", 900, 400, 4_000);
}

export function v14_5SlidesEnabled(): boolean {
  return envFlag("ROCKO_V14_5_SLIDES", true);
}

export function v14_5Debug(): boolean {
  return Boolean(envText("ROCKO_V14_5_DEBUG"));
}
