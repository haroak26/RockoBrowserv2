function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function v8RouteTimeoutMs(): number {
  return envNumber("ROCKO_V8_ROUTE_TIMEOUT_MS", 90_000, 30_000, 300_000);
}

/** One d1.2-ultra call decides route and utility for the whole turn. */
export function v8PlanTimeoutMs(): number {
  return envNumber("ROCKO_V8_PLAN_TIMEOUT_MS", 900, 300, 4_000);
}

export function v8SearchWaitMs(): number {
  return envNumber("ROCKO_V8_SEARCH_WAIT_MS", 3_000, 400, 8_000);
}

export function v8SearchTimeoutMs(): number {
  return envNumber("ROCKO_V8_SEARCH_TIMEOUT_MS", 8_000, 1_000, 20_000);
}

export function v8PageFetchLimit(): number {
  return envNumber("ROCKO_V8_PAGE_FETCHES", 2, 0, 3);
}

export function v8PageFetchWaitMs(): number {
  return envNumber("ROCKO_V8_PAGE_FETCH_WAIT_MS", 1_500, 300, 5_000);
}

export function v8MaxNotesChars(): number {
  return envNumber("ROCKO_V8_MAX_NOTES_CHARS", 4_000, 1_000, 12_000);
}

/** Writer output cap. Continuations are merged, so this is per pass. */
export function v8MaxTokens(): number {
  return envNumber("ROCKO_V8_MAX_TOKENS", 2_048, 256, 8_192);
}

/** Whole-turn history budget for the writer conversation. */
export function v8HistoryChars(): number {
  return envNumber("ROCKO_V8_HISTORY_CHARS", 12_000, 2_000, 48_000);
}

/** A follow-up that arrives with no new facts of its own stays cheap. */
export function v8FollowUpMaxTokens(): number {
  return envNumber("ROCKO_V8_FOLLOW_UP_MAX_TOKENS", 700, 256, 8_192);
}
