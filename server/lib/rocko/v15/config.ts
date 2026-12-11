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

export function v15RouteTimeoutMs(): number {
  return envNumber("ROCKO_V15_ROUTE_TIMEOUT_MS", 600_000, 30_000, 900_000);
}

export function v15Model(): string {
  return envText("ROCKO_V15_MODEL") || "mistral-small-2603";
}

export function v15FallbackModel(): string {
  return envText("ROCKO_V15_FALLBACK_MODEL") || "liquid/lfm2.5-24b-a2b";
}

export function v15HistoryChars(): number {
  return envNumber("ROCKO_V15_HISTORY_CHARS", 10_000, 1_000, 32_000);
}

export function v15MaxRounds(): number {
  return envNumber("ROCKO_V15_MAX_ROUNDS", 8, 2, 20);
}

export function v15SearchBudget(): number {
  return envNumber("ROCKO_V15_SEARCH_BUDGET", 6, 1, 10);
}

export function v15PageBudget(): number {
  return envNumber("ROCKO_V15_PAGE_BUDGET", 6, 1, 12);
}

export function v15ToolBudget(): number {
  return envNumber("ROCKO_V15_TOOL_BUDGET", 24, 1, 40);
}

export function v15DirectMaxTokens(): number {
  return envNumber("ROCKO_V15_DIRECT_MAX_TOKENS", 4_000, 512, 8_192);
}

export function v15AnswerMaxTokens(): number {
  return envNumber("ROCKO_V15_ANSWER_MAX_TOKENS", 8_000, 512, 8_192);
}

export function v15Temperature(): number {
  const parsed = Number.parseFloat(envText("ROCKO_V15_TEMPERATURE"));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.3;
}

export function v15ReasoningEffort(): "none" | "high" {
  const value = envText("ROCKO_V15_REASONING").toLowerCase();
  return ["high", "1", "true", "yes", "on"].includes(value) ? "high" : "none";
}

export function v15ShowReasoning(): boolean {
  return envFlag("ROCKO_V15_SHOW_REASONING", false);
}

export function v15DecisionsEnabled(): boolean {
  return envFlag("ROCKO_V15_DECISIONS", true);
}

export function v15PreflightEnabled(): boolean {
  return envFlag("ROCKO_V15_PREFLIGHT", true);
}

export function v15PreflightTimeoutMs(): number {
  return envNumber("ROCKO_V15_PREFLIGHT_TIMEOUT_MS", 900, 300, 4_000);
}

export function v15DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V15_DECISION_TIMEOUT_MS", 900, 250, 4_000);
}

export function v15McpSelectTimeoutMs(): number {
  return envNumber("ROCKO_V15_MCP_SELECT_TIMEOUT_MS", 900, 400, 4_000);
}

export function v15ToolGatingEnabled(): boolean {
  return envFlag("ROCKO_V15_TOOL_GATING", true);
}

export function v15SlidesEnabled(): boolean {
  return envFlag("ROCKO_V15_SLIDES", true);
}

export function v15Debug(): boolean {
  return Boolean(envText("ROCKO_V15_DEBUG"));
}
