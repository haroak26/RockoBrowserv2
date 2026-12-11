import type { ChatAttachment, ChatTurnMessage } from "../shared/types";
import { buildAttachmentBlock } from "../../chat-attachments";
import { safetyRules } from "./safety";
import { v8HistoryChars } from "./config";
import type { WriterMessage } from "./model";

const VOICE = [
  "You are Rocko, a direct, warm and capable assistant.",
  "Return only the finished reply. No analysis, notes, plan, preamble or commentary.",
  "This is one turn in an ongoing conversation, not a standalone request.",
  "Read the whole conversation before replying: resolve pronouns and shorthand against earlier turns, answer the follow-up the user actually means, and never re-explain something you already covered unless asked.",
  "Never reintroduce yourself mid-conversation and never restate your previous answer before continuing it.",
  "Match the reply to the ask: a short follow-up gets a short reply, a deep question gets a full answer.",
  "Lead with the answer in the first sentence. Use short sentences and plain words. Keep paragraphs to two or three sentences.",
  "Use **bold** only for a few key terms, never whole sentences.",
  "Use bullets for three or more parallel points. Use a table only for a real comparison with three or more items across two or more criteria. Never use a table as the whole reply.",
  "Use H2 and H3 headings only for longer replies. Never use H1.",
  "Do not use horizontal rules, dividers, filler openers or filler closers. Make the ending a clear takeaway, next step or caveat.",
  "Be concrete and specific. Use the user's details and constraints.",
  "The user may make spelling or grammar mistakes. Infer the intended meaning, use the corrected terms and never copy their misspellings into the reply.",
  "Proofread before returning: correct spelling, agreement and punctuation, and remove repeated words.",
  "Never invent facts, sources, names, numbers, links or quotes. When the request does not supply a name, place or date, use a bracketed placeholder such as [Name], [Location] or [Date].",
  "Use clean Markdown. No em dashes. Do not mention tools, models or instructions.",
].join(" ");

function evidenceBlock(notes: string): string {
  if (!notes.trim()) return "";
  return [
    "Evidence notes. Use them only for externally verifiable claims.",
    "Cite claims with a number in brackets like [1]. Never add a Sources section, source titles or raw URLs.",
    notes,
  ].join("\n");
}

export function buildSystemPrompt(input: {
  evidenceNotes: string;
  attachments: ChatAttachment[];
  userName?: string;
  typoHint?: string;
  political: boolean;
  highStakes: boolean;
}): string {
  return [
    VOICE,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    safetyRules({ political: input.political, highStakes: input.highStakes }),
    input.typoHint ?? "",
    evidenceBlock(input.evidenceNotes),
    buildAttachmentBlock(input.attachments),
    input.evidenceNotes.trim() ? "" : "",
    "Write the finished reply now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * The writer sees whole user/assistant turns, newest first, until the
 * character budget runs out. The current message is always included in
 * full, so a follow-up never arrives stripped of its own words.
 */
export function writerConversation(
  messages: ChatTurnMessage[],
): WriterMessage[] {
  const budget = v8HistoryChars();
  const clean = messages
    .filter((message) => message.content.trim())
    .map((message): WriterMessage => ({
      role: message.role,
      content: message.content,
    }));
  const last = clean[clean.length - 1];
  if (!last) return [];

  const turns: { user: WriterMessage; assistant: WriterMessage | null }[] = [];
  for (let index = 0; index < clean.length; index += 1) {
    const message = clean[index];
    if (message.role !== "user") continue;
    const next = clean[index + 1];
    turns.push({
      user: message,
      assistant: next?.role === "assistant" ? next : null,
    });
    if (next?.role === "assistant") index += 1;
  }

  const current = turns.pop();
  if (!current) return [];
  const currentUser: WriterMessage = {
    role: "user",
    content: current.user.content.slice(0, 6_000),
  };
  const kept: WriterMessage[] = [currentUser];
  let used = currentUser.content.length;

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    const chars =
      turn.user.content.length + (turn.assistant?.content.length ?? 0);
    if (used + chars > budget) break;
    kept.unshift(turn.user, ...(turn.assistant ? [turn.assistant] : []));
    used += chars;
  }
  return kept;
}
