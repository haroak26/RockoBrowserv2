import { runDecision, type DecisionResult } from "../../liquid";

function recordOf(answer: unknown): Record<string, unknown> | null {
  return answer && typeof answer === "object" && !Array.isArray(answer)
    ? (answer as Record<string, unknown>)
    : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeOption(value: string): string {
  return value.toLowerCase().replace(/[\s-]+/g, "_").trim();
}

function matchOption(value: string, allowed?: readonly string[]): string | null {
  if (!allowed) return value;
  const normalized = normalizeOption(value);
  return (
    allowed.find(
      (entry) =>
        entry === value ||
        normalizeOption(entry) === normalized ||
        normalizeOption(entry) === normalizeOption(value),
    ) ?? null
  );
}

export function readChoice(answer: unknown, allowed?: readonly string[]): string | null {
  const record = recordOf(answer);
  if (!record) {
    const direct = stringOrNull(answer);
    return direct ? matchOption(direct, allowed) : null;
  }
  for (const candidate of [record.choice, record.value, record.label, record.answer]) {
    const value = stringOrNull(candidate);
    if (!value) continue;
    const match = matchOption(value, allowed);
    if (match) return match;
  }
  return null;
}

export function readConfidence(answer: unknown): number | null {
  return numberOrNull(recordOf(answer)?.confidence);
}

export function readNoul(answer: unknown): number | null {
  const record = recordOf(answer);
  if (!record) return numberOrNull(answer);
  const value = numberOrNull(
    record.noul ?? record.probability ?? record.score ?? record.confidence,
  );
  if (value !== null) return value;
  if (record.choice === "true" || record.choice === true) return 1;
  if (record.choice === "false" || record.choice === false) return 0;
  return null;
}

export async function decide(input: {
  state: unknown;
  questions: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs: number;
}): Promise<DecisionResult | null> {
  return runDecision({
    state: input.state,
    questions: input.questions,
    signal: input.signal,
    timeoutMs: input.timeoutMs,
  }).catch(() => null);
}
