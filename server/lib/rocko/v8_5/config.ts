function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envText(name: string, fallback: string, allowed: string[]): string {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  return allowed.includes(value) ? value : fallback;
}

export function v85RouteTimeoutMs(): number {
  return envNumber("ROCKO_V8_5_ROUTE_TIMEOUT_MS", 90_000, 30_000, 300_000);
}

/** Deadline for the d1.2-ultra usefulness question on ambiguous turns. */
export function v85PlanTimeoutMs(): number {
  return envNumber("ROCKO_V8_5_PLAN_TIMEOUT_MS", 900, 300, 4_000);
}

/** How long a speculative search result is kept warm for the first tool call. */
export function v85SearchWaitMs(): number {
  return envNumber("ROCKO_V8_5_SEARCH_WAIT_MS", 3_000, 400, 8_000);
}

export function v85SearchTimeoutMs(): number {
  return envNumber("ROCKO_V8_5_SEARCH_TIMEOUT_MS", 8_000, 1_000, 20_000);
}

export function v85PageFetchLimit(): number {
  return envNumber("ROCKO_V8_5_PAGE_FETCHES", 2, 0, 3);
}

export function v85PageFetchWaitMs(): number {
  return envNumber("ROCKO_V8_5_PAGE_FETCH_WAIT_MS", 1_500, 300, 5_000);
}

export function v85MaxNotesChars(): number {
  return envNumber("ROCKO_V8_5_MAX_NOTES_CHARS", 4_000, 1_000, 12_000);
}

/** Writer output cap per pass. Continuations are merged into one reply. */
export function v85MaxTokens(): number {
  return envNumber("ROCKO_V8_5_MAX_TOKENS", 2_048, 256, 8_192);
}

/** Whole-turn history budget for the writer conversation. */
export function v85HistoryChars(): number {
  return envNumber("ROCKO_V8_5_HISTORY_CHARS", 12_000, 2_000, 48_000);
}

/** A short follow-up that arrives with no new facts of its own stays cheap. */
export function v85FollowUpMaxTokens(): number {
  return envNumber("ROCKO_V8_5_FOLLOW_UP_MAX_TOKENS", 700, 256, 8_192);
}

/** How many writer rounds may carry tool calls before the model must answer. */
export function v85MaxToolRounds(): number {
  return envNumber("ROCKO_V8_5_MAX_TOOL_ROUNDS", 2, 0, 3);
}

/**
 * "auto" keeps Mistral Small 4 instant (reasoning_effort "none") and spends
 * "high" only on clearly deep turns; "none"/"high" pin the effort outright.
 */
export function v85ReasoningEffortMode(): "auto" | "none" | "high" {
  return envText("ROCKO_V8_5_REASONING_EFFORT", "auto", ["auto", "none", "high"]) as
    | "auto"
    | "none"
    | "high";
}
