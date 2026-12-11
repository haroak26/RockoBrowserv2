import { completeModel } from "../shared/model";
import type { MarcoConversationMessage } from "../shared/events";
import { isLiquidConfigured } from "../../liquid";
import { stripEmDashes, stripThinkTags } from "../shared/text";
import { detectOutputLeak } from "@shared/privacy-protocol";

const TITLE_MAX_CHARS = 44;
const TITLE_META =
  /^(?:chat|conversation|title|new chat|untitled|rocko|assistant|summary)$/i;

export function isChatConfigured(): boolean {
  return isLiquidConfigured();
}

function cleanTitle(raw: string): string {
  let title = stripEmDashes(stripThinkTags(raw))
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/^(?:title|chat title|conversation title)\s*[:\-–—]\s*/i, "");
  title = title.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").trim();
  title = title.replace(/[.!?,;:。！？…]+$/g, "").trim();
  if (!title || TITLE_META.test(title)) return "";
  if (title.length > TITLE_MAX_CHARS) {
    const clipped = title.slice(0, TITLE_MAX_CHARS);
    const lastSpace = clipped.lastIndexOf(" ");
    title = (lastSpace > 20 ? clipped.slice(0, lastSpace) : clipped).trimEnd();
  }
  return title;
}

export async function generateTitle(
  message: string,
  signal: AbortSignal,
): Promise<string> {
  const result = await completeModel(
    [{ role: "user", content: message.slice(0, 4_000) }],
    signal,
    {
      systemPrompt: [
        "You name chat conversations.",
        "Write a title for the user's message that is short but understandable out of context.",
        "Use 2 to 6 words, at most 44 characters.",
        "Use sentence case with no quotes, no trailing punctuation and no label prefix.",
        "Never use em dashes.",
        "Reply with the title only.",
      ].join(" "),
      thinking: false,
      maxTokens: 32,
      temperature: 0.2,
    },
  );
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

const ROUTINE_PROMPT = [
  "Turn the user's request into one scheduled routine for an AI assistant.",
  "Return only JSON with the keys name, description, time, schedule, prompt and steps.",
  "name is a short label of 2-5 words. description is one short sentence.",
  "time is a 24-hour clock value in HH:MM form. Choose a sensible default if the user did not give one.",
  'schedule is exactly one of "daily", "weekdays" or "weekly".',
  "prompt is the exact instruction the assistant should run each time, written in the second person.",
  "steps is an array of 3-5 short present-progress labels describing what you are doing, personalised with the actual routine details.",
  "Never use em dashes anywhere in the JSON.",
  "Do not add anything outside the JSON object.",
].join(" ");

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
  const result = await completeModel(
    [{ role: "user", content: request.slice(0, 2_000) }],
    signal,
    {
      systemPrompt: ROUTINE_PROMPT,
      thinking: false,
      maxTokens: 500,
      temperature: 0.2,
    },
  );
  return parseRoutine(result.content);
}

export async function improveAnswer(
  history: { role: "user" | "assistant"; content: string }[],
  answer: string,
  signal: AbortSignal,
  userName?: string,
): Promise<string> {
  const conversation: MarcoConversationMessage[] = [
    ...history.slice(-4).map((message) => ({
      role: message.role,
      content: message.content.slice(0, 4_000),
    })),
    { role: "user", content: `Draft answer:\n\n${answer}` },
  ];
  const result = await completeModel(conversation, signal, {
    systemPrompt: [
      "You are a precise editor for a finished chat answer.",
      "Fix clear issues: spelling, grammar, names, placeholders, and any part of the request that is missing or misunderstood.",
      "If the answer is generic or thin, add the specific example, number, tradeoff or next step that makes it genuinely useful.",
      "Stay close to the original length; never grow the answer by more than about a quarter.",
      userName ? `The user's name is ${userName}; use it for any signature.` : "",
      "Preserve the original structure, formatting, links and intent.",
      "Remove every em dash. Return only the corrected answer text.",
    ]
      .filter(Boolean)
      .join(" "),
    thinking: false,
    maxTokens: Math.min(4_096, Math.max(1_024, answer.length * 2)),
    temperature: 0.2,
  });
  const revised = stripEmDashes(stripThinkTags(result.content)).trim();
  if (!revised || detectOutputLeak(revised)) return answer;
  return revised;
}
