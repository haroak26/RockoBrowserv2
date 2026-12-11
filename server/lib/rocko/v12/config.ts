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

export function v12RouteTimeoutMs(): number {
  return envNumber("ROCKO_V12_ROUTE_TIMEOUT_MS", 300_000, 30_000, 600_000);
}

export function v12Model(): string {
  return envText("ROCKO_V12_MODEL") || "mistral-small-2603";
}

export function v12FallbackModel(): string {
  return envText("ROCKO_V12_FALLBACK_MODEL") || "lfm2.5-24b-a2b";
}

export function v12HistoryChars(): number {
  return envNumber("ROCKO_V12_HISTORY_CHARS", 8_000, 1_000, 32_000);
}

/** Older-turn memory budget in characters. */
export function v12MemoryChars(): number {
  return envNumber("ROCKO_V12_MEMORY_CHARS", 1_600, 400, 4_000);
}

/** Maximum number of task turns in one planned reply. */
export function v12MaxTasks(): number {
  return envNumber("ROCKO_V12_MAX_TASKS", 6, 1, 8);
}

/** Model rounds inside one task turn. */
export function v12MaxTaskTurns(): number {
  return envNumber("ROCKO_V12_MAX_TASK_TURNS", 5, 1, 8);
}

/** Engine-driven follow-up search waves inside one research/compare stage. */
export function v12MaxEvidenceWaves(): number {
  return envNumber("ROCKO_V12_MAX_EVIDENCE_WAVES", 2, 1, 4);
}

/** Independent worker stages that may run at the same time. */
export function v12WorkerConcurrency(): number {
  return envNumber("ROCKO_V12_WORKER_CONCURRENCY", 2, 1, 4);
}

export function v12SearchBudget(): number {
  return envNumber("ROCKO_V12_SEARCH_BUDGET", 6, 1, 8);
}

export function v12PageBudget(): number {
  return envNumber("ROCKO_V12_PAGE_BUDGET", 5, 1, 10);
}

export function v12ToolBudget(): number {
  return envNumber("ROCKO_V12_TOOL_BUDGET", 16, 1, 32);
}

export function v12DirectMaxTokens(): number {
  return envNumber("ROCKO_V12_DIRECT_MAX_TOKENS", 4_000, 512, 8_192);
}

export function v12AnswerMaxTokens(): number {
  return envNumber("ROCKO_V12_ANSWER_MAX_TOKENS", 7_000, 512, 8_192);
}

export function v12TaskMaxTokens(): number {
  return envNumber("ROCKO_V12_TASK_MAX_TOKENS", 2_200, 256, 8_192);
}

export function v12Temperature(): number {
  const parsed = Number.parseFloat(envText("ROCKO_V12_TEMPERATURE"));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.35;
}

export function v12ReasoningEffort(): "none" | "high" {
  const value = envText("ROCKO_V12_REASONING").toLowerCase();
  return ["0", "off", "false", "no", "none"].includes(value) ? "none" : "high";
}

export function v12DecisionTimeoutMs(): number {
  return envNumber("ROCKO_V12_DECISION_TIMEOUT_MS", 1_500, 300, 8_000);
}

export function v12BriefTimeoutMs(): number {
  return envNumber("ROCKO_V12_BRIEF_TIMEOUT_MS", 2_500, 300, 10_000);
}

export function v12DecisionsEnabled(): boolean {
  return envFlag("ROCKO_V12_DECISIONS", true);
}

export function v12Debug(): boolean {
  return Boolean(envText("ROCKO_V12_DEBUG"));
}

export function v12ContextChars(): number {
  return envNumber("ROCKO_V12_CONTEXT_CHARS", 3_200, 800, 12_000);
}

export function v12StewardModel(): string {
  return envText("ROCKO_V12_STEWARD_MODEL") || envText("ROCKO_V12_MODEL") || "mistral-small-2603";
}

export function v12StewardTimeoutMs(): number {
  return envNumber("ROCKO_V12_STEWARD_TIMEOUT_MS", 5_000, 800, 20_000);
}

export function v12StewardEnabled(): boolean {
  return envFlag("ROCKO_V12_STEWARD", true);
}

/** Decision-model deadline for routing the user's MCP servers. */
export function v12McpSelectTimeoutMs(): number {
  return envNumber("ROCKO_V12_MCP_SELECT_TIMEOUT_MS", 1_600, 600, 5_000);
}
