import { completeChat, type ChatProvider } from "../../liquid";
import { normalizeCorrections } from "../v11/engine/hygiene";
import type { Correction } from "../v11/engine/types";

export interface V14Brief {
  planNote: string;
  tasks: string[];
  queries: string[];
  corrections: Correction[];
  latencyMs: number;
}

const BRIEF_SYSTEM = `You are Rocko's fast brief. Read the user request and return ONLY compact JSON in this exact shape:
{"plan_note":"one short sentence","tasks":["short task"],"queries":["short search query"],"corrections":[{"from":"misspelled text exactly as typed","to":"correct spelling"}]}

Rules:
- plan_note: one natural sentence, max 20 words, describing how you will approach the request. It is shown to the user before any work starts. No greeting and no restating the request.
- tasks: one short line per required part, max 6, in the order requested. Include every part. If it is a single simple request, return one line.
- queries: 1 to 3 short, specific search queries when the request needs current or externally verifiable facts. Use the current year from "today" when recency matters; never use a remembered year. Empty array otherwise.
- corrections: only clear spelling or typing errors. Preserve the user's exact casing in "from". Ignore names, brands, jargon, code and foreign words. Empty array if none.
- Write the note and tasks in the same language as the user request.
- Use the actual request. Never copy the example text.
- No prose, no markdown, no explanations.`;

function providerFor(model: string): ChatProvider {
  return model.startsWith("mistral/") ? "mistral" : "liquid";
}

function cleanModel(model: string): string {
  return model.replace(/^(?:mistral|liquid)\//, "").trim();
}

function withTimeout(
  parent: AbortSignal,
  ms: number,
): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), Math.max(1, ms));
  timer.unref?.();
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", abort);
    },
  };
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function strings(value: unknown, max: number, cap = 140): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const output: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const text = entry
      .replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, cap);
    if (text.length < 3) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(text);
    if (output.length >= max) break;
  }
  return output;
}

function correctionsFrom(value: unknown, message: string): Correction[] {
  if (!Array.isArray(value)) return [];
  const corrections: Correction[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const from = typeof record.from === "string" ? record.from.trim() : "";
    const to = typeof record.to === "string" ? record.to.trim() : "";
    if (!from || !to) continue;
    corrections.push({ from, to });
  }
  return normalizeCorrections(corrections, message);
}

export async function runBrief(input: {
  message: string;
  today: string;
  model: string;
  timeoutMs: number;
  signal: AbortSignal;
  onUsage?: (usage: unknown) => void;
}): Promise<V14Brief | null> {
  const startedAt = Date.now();
  const timed = withTimeout(input.signal, input.timeoutMs);
  try {
    const result = await completeChat({
      model: cleanModel(input.model),
      provider: providerFor(input.model),
      messages: [
        { role: "system", content: BRIEF_SYSTEM },
        {
          role: "user",
          content: JSON.stringify({
            today: input.today,
            request: input.message.slice(0, 4_000),
          }),
        },
      ],
      maxTokens: 480,
      temperature: 0,
      thinking: false,
      reasoningEffort: "none",
      signal: timed.signal,
    });
    if (result.usage) input.onUsage?.(result.usage);
    const parsed = extractJsonObject(result.content);
    if (!parsed) return null;
    const note = typeof parsed.plan_note === "string" ? parsed.plan_note.trim() : "";
    return {
      planNote: note.slice(0, 180),
      tasks: strings(parsed.tasks ?? parsed.task, 6),
      queries: strings(parsed.queries ?? parsed.query, 3, 180),
      corrections: correctionsFrom(parsed.corrections, input.message),
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return null;
  } finally {
    timed.done();
  }
}
