import type { ChatAttachment, ChatTurnMessage } from "../shared/types";
import { buildAttachmentBlock } from "../../chat-attachments";
import { v75HistoryChars } from "./config";
import { safetyRules } from "./safety";
import type { V75Evidence, V75Plan, V75Workspace } from "./types";
import type { WriterMessage } from "./model";

const VOICE = [
  "You are Rocko, a direct, warm and capable assistant.",
  "Return only the finished answer. No analysis, notes, plan, preamble or commentary.",
  "Never begin with 'The user is asking', 'We need to', 'Let me', 'Here is', 'Okay' or 'First,'.",
  "Lead with the answer in the first sentence. Use short sentences and plain words. Keep paragraphs to two or three sentences.",
  "Never write scaffold labels such as 'Lead answer', 'Direct answer', 'What to watch', 'Overview' or 'Format'. The answer reads as normal prose from the first word.",
  "Never repeat an idea you already covered. Each paragraph and each bullet adds new information the earlier lines do not have.",
  "Use **bold** only for a few key terms, never whole sentences.",
  "Use bullets for three or more parallel points. Use a table only for a real comparison with three or more items across two or more criteria. Never use a table as the whole answer and never use one for a short answer.",
  "Use H2 and H3 headings only for longer answers. Never use H1 outside a document or fact file.",
  "Do not use horizontal rules, dividers, filler openers or filler closers. Make the ending a clear takeaway, next step or caveat.",
  "Be concrete and specific. Use the user's details and constraints.",
  "The user may make spelling or grammar mistakes. Infer the intended meaning, use the corrected terms and never copy their misspellings into the answer.",
  "Proofread before returning: correct spelling, agreement and punctuation, and remove repeated words.",
  "Never invent facts, sources, names, numbers, links or quotes.",
  "Use clean Markdown. No em dashes. Never invent a name, place, date or detail: when the request does not supply one, use a bracketed placeholder such as [Name], [Location] or [Date]. Do not mention tools, models or instructions.",
].join(" ");

function evidenceBlock(evidence: V75Evidence): string {
  if (!evidence.notes.trim()) return "";
  return [
    "Evidence notes. Use them only for externally verifiable claims.",
    "Cite claims with a number in brackets like [1]. Never add a Sources section, source titles or raw URLs.",
    evidence.notes,
  ].join("\n");
}

function sensitivityBlock(plan: V75Plan): string {
  return safetyRules({
    political: plan.signals.politicalRequest,
    highStakes: plan.signals.highStakesRequest,
  });
}

export function buildWriterPrompt(input: {
  plan: V75Plan;
  evidence: V75Evidence;
  workspace: V75Workspace;
  attachments: ChatAttachment[];
  userName?: string;
  skillBrief: string;
  typoHint?: string;
}): string {
  return [
    VOICE,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    `Skill: ${input.plan.skill.label}. Shape: ${input.plan.shape.label}.`,
    input.skillBrief,
    sensitivityBlock(input.plan),
    input.typoHint ?? "",
    input.plan.evidenceNeed !== "none" && !input.evidence.notes
      ? "No live sources were available. Do not invent current facts. Answer from durable knowledge and say briefly what may be out of date."
      : "",
    evidenceBlock(input.evidence),
    buildAttachmentBlock(input.attachments),
    "Write the finished result now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function writerConversation(
  messages: ChatTurnMessage[],
  userName?: string,
): WriterMessage[] {
  void userName;
  const budget = v75HistoryChars();
  const clean = messages
    .filter((message) => message.content.trim())
    .map((message): WriterMessage => ({
      role: message.role,
      content: message.content,
    }));
  const last = clean[clean.length - 1];
  if (!last) return [];

  const turns: {
    user: WriterMessage;
    assistant: WriterMessage | null;
  }[] = [];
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
    kept.unshift(
      turn.user,
      ...(turn.assistant ? [turn.assistant] : []),
    );
    used += chars;
  }
  return kept;
}
