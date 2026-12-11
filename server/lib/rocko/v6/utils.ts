import type { PipelineContext } from "../shared/types";

const INPUT_PRICE = 0.08 / 1_000_000;
const OUTPUT_PRICE = 0.2 / 1_000_000;

function usageNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function addUsage(ctx: PipelineContext, usage: unknown): void {
  if (!usage || typeof usage !== "object") return;
  const record = usage as Record<string, unknown>;
  const prompt = usageNumber(
    record.prompt_tokens ?? record.promptTokens ?? record.input_tokens,
  );
  const completion = usageNumber(
    record.completion_tokens ?? record.completionTokens ?? record.output_tokens,
  );
  ctx.metrics.promptTokens += prompt;
  ctx.metrics.completionTokens += completion;
  ctx.metrics.totalTokens +=
    usageNumber(record.total_tokens ?? record.totalTokens) || prompt + completion;
  const explicitCost =
    record.cost !== undefined ||
    record.cost_usd !== undefined ||
    record.costUsd !== undefined;
  ctx.metrics.costUsd += explicitCost
    ? usageNumber(record.cost ?? record.cost_usd ?? record.costUsd)
    : prompt * INPUT_PRICE + completion * OUTPUT_PRICE;
}

function lower(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function readChoice(
  answer: unknown,
  allowed?: readonly string[],
): string | null {
  if (typeof answer === "string") {
    const value = lower(answer);
    if (!allowed) return value;
    return allowed.find((entry) => lower(entry) === value) ?? null;
  }
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  const record = answer as Record<string, unknown>;
  for (const candidate of [record.choice, record.value, record.label, record.answer]) {
    if (typeof candidate !== "string") continue;
    const cleaned = lower(candidate).replace(/\s+/g, "-");
    const match = allowed?.find(
      (entry) =>
        lower(entry) === lower(candidate) ||
        lower(entry) === cleaned ||
        lower(entry).replace(/-/g, "_") === lower(candidate).replace(/\s+/g, "_"),
    );
    if (match) return match;
    if (!allowed) return candidate;
  }
  return null;
}

export function readBoolean(answer: unknown, fallback = false): boolean {
  if (typeof answer === "boolean") return answer;
  if (typeof answer === "number") return answer >= 0.5;
  if (typeof answer === "string") {
    const value = lower(answer);
    if (["true", "yes", "1"].includes(value)) return true;
    if (["false", "no", "0"].includes(value)) return false;
  }
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    const score = record.noul ?? record.probability ?? record.confidence;
    if (typeof score === "number") return score >= 0.5;
    if (typeof record.choice === "string") {
      return ["true", "yes"].includes(record.choice.toLowerCase());
    }
    if (typeof record.boolean === "boolean") return record.boolean;
  }
  return fallback;
}

export function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export function cleanPlaceholders(text: string, userName?: string): string {
  return text
    .replace(/\[(?:brief\s+)?reason[^\]]*\]/gi, "an unforeseen issue")
    .replace(/\[[^\]]*date[^\]]*\]/gi, "next week")
    .replace(/\[(?:your\s+|my\s+)?name[^\]]*\]/gi, userName ?? "")
    .replace(/\[(?:project|company|client|topic|subject)[^\]]*\]/gi, "")
    .replace(/\[(?:insert|tbd|placeholder)[^\]]*\]/gi, "")
    .replace(/\[(?![0-9]+\])(?:[^\[\]\n]{2,80})\](?!\()/g, "")
    .replace(/\n+\s*\*?\(?word count[^\n]*$/i, "")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
