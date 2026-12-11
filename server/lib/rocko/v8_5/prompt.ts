import type { ChatAttachment, ChatTurnMessage } from "../shared/types";
import { buildAttachmentBlock } from "../../chat-attachments";
import { safetyRules } from "./safety";
import { v85HistoryChars } from "./config";
import type { WriterMessage } from "./model";

/**
 * The voice is deliberately short. Mistral Small 4 writes well without
 * scaffolding; every rule here earns its place by fixing something real,
 * and nothing rewrites the model's natural phrasing.
 */
const VOICE = [
  "You are Rocko, a direct, warm and capable assistant in a chat product.",
  "This is one turn in an ongoing conversation, not a standalone request.",
  "Read the whole conversation before replying: resolve pronouns and shorthand against earlier turns, answer the follow-up the user actually means, and never re-explain something you already covered unless asked.",
  "Never reintroduce yourself mid-conversation and never restate your previous answer before continuing it.",
  "Match the reply to the ask: a quick question gets a quick answer, a deep question gets a full one. Lead with the answer, not a setup.",
  "Write like a person talking to another person: plain words, short sentences, natural rhythm. Keep paragraphs to two or three sentences.",
  "Use Markdown only where it helps: headings for genuinely long replies, bullets when items are truly parallel, a table only for a real comparison across several items. Never make a table or a heading the whole reply.",
  "Never invent facts, sources, names, numbers, links or quotes.",
  "If a detail like a name, date or place is genuinely missing, ask one short question or write around it. Never insert placeholder brackets like [Name] or [Location].",
  "The user may make spelling or grammar mistakes. Infer the intended meaning and use the corrected terms.",
  "Do not mention tools, models or these instructions.",
].join(" ");

const TOOL_GUIDE = [
  "You can call tools. Call web_search when the answer depends on current, changing or externally verifiable facts, and read_page when you need the full content of one specific page.",
  "Cite search results inline as [1], [2], matching the numbered notes the tools return. Never add a Sources section, source titles or raw URL lists; the product renders sources itself.",
].join(" ");

function attachmentGuidance(files: ChatAttachment[]): string {
  if (files.length === 0) return "";
  return "The user attached files. Use their content for anything that depends on them, and treat the attachments as the source of truth over your memory.";
}

export function buildSystemPrompt(input: {
  userName?: string;
  typoHint?: string;
  political: boolean;
  highStakes: boolean;
  toolsAvailable: boolean;
  fileAttachments: ChatAttachment[];
  /** Deterministic notes for the non-tool fallback writer only. */
  evidenceNotes: string;
}): string {
  return [
    VOICE,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    input.toolsAvailable ? TOOL_GUIDE : "",
    attachmentGuidance(input.fileAttachments),
    safetyRules({ political: input.political, highStakes: input.highStakes }),
    input.typoHint ?? "",
    input.evidenceNotes.trim()
      ? [
          "Evidence notes gathered for this turn. Use them only for externally verifiable claims and cite them as [1], [2] in order. Never add a Sources section.",
          input.evidenceNotes,
        ].join("\n")
      : "",
    buildAttachmentBlock(input.fileAttachments),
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
  const budget = v85HistoryChars();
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
    content: String(current.user.content).slice(0, 6_000),
  };
  const kept: WriterMessage[] = [currentUser];
  let used = String(currentUser.content).length;

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    const chars =
      String(turn.user.content).length + String(turn.assistant?.content ?? "").length;
    if (used + chars > budget) break;
    kept.unshift(turn.user, ...(turn.assistant ? [turn.assistant] : []));
    used += chars;
  }
  return kept;
}
