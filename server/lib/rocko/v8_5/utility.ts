import { completeChat, isLiquidConfigured, isMistralConfigured } from "../../liquid";
import { stripEmDashes, stripThinkTags } from "../shared/text";
import { isGenericChatTitle, sanitizeChatTitle } from "@shared/title";
import { fixTypos } from "@shared/typos";

const META_TITLE = /^(?:chat|conversation|title|new chat|untitled|rocko|assistant|summary)$/i;

/**
 * v8.5 writes with either provider, so the chat is configured when at
 * least one of them has a key. Decisions still need Liquid and fail open
 * to deterministic routing without it.
 */
export function isChatConfigured(): boolean {
  return isLiquidConfigured() || isMistralConfigured();
}

function cleanTitle(raw: string): string {
  let title = fixTypos(stripEmDashes(stripThinkTags(raw)))
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/^(?:title|chat title|conversation title)\s*[:\-–—]\s*/i, "");
  title = title.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").trim();
  title = sanitizeChatTitle(title);
  if (!title || META_TITLE.test(title) || isGenericChatTitle(title)) return "";
  return title;
}

export async function generateTitle(
  message: string,
  signal: AbortSignal,
  reply?: string,
): Promise<string> {
  const user = reply?.trim()
    ? `User: ${message.slice(0, 4_000)}

Assistant reply (context only, do not repeat it):
${reply.slice(0, 2_000)}

Title:`
    : `User: ${message.slice(0, 4_000)}

Title:`;
  const result = await completeChat({
    model: process.env.ROCKO_TITLE_MODEL ?? "lfm3-1.7b",
    messages: [
      {
        role: "system",
        content: [
          "You label chats with an ultra-short 3 to 4 word noun phrase that captures what the user asked about.",
          "Use the request's own topic words. Prefer nouns over verbs. Never answer the question.",
          "If the request includes meaningful attachment filenames, use their subject words when they describe the topic. Ignore generic words such as image, screenshot, logo, final or copy when a better subject exists.",
          "No quotes, punctuation, dates, versions, labels or extra sentences. Sentence case.",
          "Reply with only the title.",
          'Examples: "can you compare the latest OpenAI models for coding?" -> "OpenAI models comparison"; "what is the latest stable Node.js version?" -> "Node.js release versions"; "help me plan a launch for my waitlist" -> "Waitlist launch plan"',
        ].join(" "),
      },
      { role: "user", content: user },
    ],
    temperature: 0.2,
    maxTokens: 16,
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
