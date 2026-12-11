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

export function v14RouteTimeoutMs(): number {
  return envNumber("ROCKO_V14_ROUTE_TIMEOUT_MS", 600_000, 30_000, 900_000);
}

export function v14Model(): string {
  return envText("ROCKO_V14_MODEL") || "mistral-small-2603";
}

export function v14FallbackModel(): string {
  return envText("ROCKO_V14_FALLBACK_MODEL") || "liquid/lfm2.5-24b-a2b";
}

export function v14BriefModel(): string {
  return envText("ROCKO_V14_BRIEF_MODEL") || "mistral/mistral-small-2603";
}

export function v14HistoryChars(): number {
  return envNumber("ROCKO_V14_HISTORY_CHARS", 10_000, 1_000, 32_000);
}

export function v14MaxRounds(): number {
  return envNumber("ROCKO_V14_MAX_ROUNDS", 8, 2, 20);
}

export function v14SearchBudget(): number {
  return envNumber("ROCKO_V14_SEARCH_BUDGET", 5, 1, 10);
}

export function v14PageBudget(): number {
  return envNumber("ROCKO_V14_PAGE_BUDGET", 5, 1, 12);
}

export function v14ToolBudget(): number {
  return envNumber("ROCKO_V14_TOOL_BUDGET", 20, 1, 40);
}

export function v14DirectMaxTokens(): number {
  return envNumber("ROCKO_V14_DIRECT_MAX_TOKENS", 4_000, 512, 8_192);
}

export function v14AnswerMaxTokens(): number {
  return envNumber("ROCKO_V14_ANSWER_MAX_TOKENS", 8_000, 512, 8_192);
}

export function v14Temperature(): number {
  const parsed = Number.parseFloat(envText("ROCKO_V14_TEMPERATURE"));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.3;
}

export function v14ReasoningMode(): "auto" | "none" | "high" {
  const value = envText("ROCKO_V14_REASONING").toLowerCase();
  if (["none", "0", "off", "false"].includes(value)) return "none";
  if (["high", "1", "on", "true", "yes"].includes(value)) return "high";
  return "auto";
}

export function v14ShowReasoning(): boolean {
  return envFlag("ROCKO_V14_SHOW_REASONING", false);
}

export function v14DecisionsEnabled(): boolean {
  return envFlag("ROCKO_V14_DECISIONS", true);
}

export function v14DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V14_DECISION_TIMEOUT_MS", 1_500, 300, 6_000);
}

export function v14PreflightTimeoutMs(): number {
  return envNumber("ROCKO_V14_PREFLIGHT_TIMEOUT_MS", 1_800, 400, 6_000);
}

export function v14BriefTimeoutMs(): number {
  return envNumber("ROCKO_V14_BRIEF_TIMEOUT_MS", 2_000, 300, 8_000);
}

export function v14CriticEnabled(): boolean {
  return envFlag("ROCKO_V14_CRITIC", true);
}

export function v14CriticTimeoutMs(): number {
  return envNumber("ROCKO_V14_CRITIC_TIMEOUT_MS", 1_500, 300, 8_000);
}

export function v14ToolGatingEnabled(): boolean {
  return envFlag("ROCKO_V14_TOOL_GATING", true);
}

export function v14PrefetchEnabled(): boolean {
  return envFlag("ROCKO_V14_PREFETCH", true);
}

export function v14PrefetchMax(): number {
  return envNumber("ROCKO_V14_PREFETCH_MAX", 2, 1, 3);
}

export function v14Debug(): boolean {
  return Boolean(envText("ROCKO_V14_DEBUG"));
}
