import { isLiquidConfigured, completeChat } from "../../liquid";
import { stripEmDashes, stripThinkTags } from "../shared/text";
import { detectOutputLeak } from "@shared/privacy-protocol";
import { fixTypos } from "@shared/typos";
import type { WriterMessage } from "./model";

const TITLE_MAX = 44;
const META_TITLE = /^(?:chat|conversation|title|new chat|untitled|rocko|assistant|summary)$/i;

export function isChatConfigured(): boolean {
  return isLiquidConfigured();
}

function cleanTitle(raw: string): string {
  let title = fixTypos(stripEmDashes(stripThinkTags(raw)))
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/^(?:title|chat title|conversation title)\s*[:\-–—]\s*/i, "");
  title = title.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").trim();
  title = title.replace(/[.!?,;:。！？…]+$/g, "").trim();
  if (!title || META_TITLE.test(title)) return "";
  if (title.length > TITLE_MAX) {
    const clipped = title.slice(0, TITLE_MAX);
    const last = clipped.lastIndexOf(" ");
    title = (last > 20 ? clipped.slice(0, last) : clipped).trimEnd();
  }
  return title;
}

export async function generateTitle(message: string, signal: AbortSignal): Promise<string> {
  const result = await completeChat({
    model: process.env.ROCKO_TITLE_MODEL ?? "lfm3-1.7b",
    messages: [
      {
        role: "system",
        content:
          "You name chat conversations. Write 2 to 6 words that make sense out of context. Sentence case. No quotes, no trailing punctuation, no label prefix, no em dashes. Reply with the title only.",
      },
      { role: "user", content: message.slice(0, 4_000) },
    ],
    temperature: 0.2,
    maxTokens: 32,
    thinking: false,
    signal,
  });
  return cleanTitle(result.content);
}

export interface RoutineDraft {
  name: string;
  description: string;
  time: string;
  schedule: "daily" | "weekdays" | "weekly";
  prompt: string;
  steps: string[];
}

function parseRoutine(raw: string): RoutineDraft | null {
  const clean = stripEmDashes(stripThinkTags(raw)).replace(/```(?:json)?/gi, "").trim();
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? clean.slice(start, end + 1) : clean;
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const prompt = typeof record.prompt === "string" ? record.prompt.trim() : "";
  if (!name || !prompt) return null;
  const description =
    typeof record.description === "string" ? record.description.trim() : "";
  const time =
    typeof record.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(record.time.trim())
      ? record.time.trim()
      : "09:00";
  const schedule =
    record.schedule === "weekdays" || record.schedule === "weekly" || record.schedule === "daily"
      ? record.schedule
      : "daily";
  const steps = Array.isArray(record.steps)
    ? record.steps
        .filter((step): step is string => typeof step === "string" && step.trim().length > 0)
        .map((step) => step.trim())
        .slice(0, 5)
    : [];
  return { name, description, time, schedule, prompt, steps };
}

export async function generateRoutine(
  request: string,
  signal: AbortSignal,
): Promise<RoutineDraft | null> {
  if (!isChatConfigured()) return null;
  const result = await completeChat({
    model: process.env.ROCKO_ROUTINE_MODEL ?? "lfm3-1.7b",
    messages: [
      {
        role: "system",
        content: [
          "Turn the user's request into one scheduled routine for an AI assistant.",
          "Return only JSON with keys name, description, time, schedule, prompt and steps.",
          "name is a short label of 2-5 words. description is one short sentence.",
          "time is HH:MM in 24-hour time. schedule is daily, weekdays or weekly.",
          "prompt is the exact instruction to run each time, in the second person.",
          "steps is an array of 3-5 short present-progress labels.",
          "No em dashes. No text outside the JSON.",
        ].join(" "),
      },
      { role: "user", content: request.slice(0, 2_000) },
    ],
    temperature: 0.2,
    maxTokens: 500,
    thinking: false,
    signal,
  });
  return parseRoutine(result.content);
}

export async function improveAnswer(
  history: { role: "user" | "assistant"; content: string }[],
  answer: string,
  signal: AbortSignal,
  userName?: string,
): Promise<string> {
  const conversation: WriterMessage[] = [
    ...history.slice(-4).map((message) => ({
      role: message.role,
      content: message.content.slice(0, 4_000),
    })),
    { role: "user", content: `Draft answer:\n\n${answer}` },
  ];
  const result = await completeChat({
    model: process.env.ROCKO_MODEL ?? "lfm3-1.7b",
    messages: [
      {
        role: "system",
        content: [
          "You are a precise editor for a finished chat answer.",
          "Fix spelling, grammar, names, placeholders and missing parts of the request.",
          "If the answer is generic, add the specific example, number or next step that makes it useful.",
          "Stay close to the original length. Preserve structure and intent.",
          userName ? `The user's name is ${userName}.` : "",
          "Remove em dashes. Return only the corrected answer.",
        ]
          .filter(Boolean)
          .join(" "),
      },
      ...conversation,
    ],
    temperature: 0.2,
    maxTokens: Math.min(4_096, Math.max(1_024, answer.length * 2)),
    thinking: false,
    signal,
  });
  const revised = stripEmDashes(stripThinkTags(result.content)).trim();
  if (!revised || detectOutputLeak(revised)) return answer;
  return revised;
}
