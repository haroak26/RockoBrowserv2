import type {
  CodeAgentPart,
  CodeCompactionPart,
  CodeFilePart,
  CodePart,
  CodePatchPart,
  CodeReasoningPart,
  CodeRetryPart,
  CodeSubtaskPart,
  CodeToolPart,
} from "@shared/rocko-code/types";
import { codeMessageText, type CodeMessageView, type CodeView } from "./code-turn-machine";

export interface CodeUserTranscriptItem {
  kind: "user";
  id: string;
  text: string;
  attachments: CodeFilePart[];
  created: number;
}

export interface CodeAssistantTranscriptItem {
  kind: "assistant";
  id: string;
  message: CodeMessageView;
  created: number;
}

export type CodeTranscriptItem = CodeUserTranscriptItem | CodeAssistantTranscriptItem;

export type CodeAssistantBlock =
  | { kind: "text"; id: string; text: string }
  | { kind: "reasoning"; id: string; part: CodeReasoningPart }
  | { kind: "tool"; id: string; part: CodeToolPart }
  | { kind: "patch"; id: string; part: CodePatchPart }
  | { kind: "subtask"; id: string; part: CodeSubtaskPart }
  | { kind: "compaction"; id: string; part: CodeCompactionPart }
  | { kind: "retry"; id: string; part: CodeRetryPart }
  | { kind: "file"; id: string; part: CodeFilePart }
  | { kind: "agent"; id: string; part: CodeAgentPart };

const STAGE_PROMPT_PREFIX = 'You are building "';
const QUALITY_RETRY_PREFIX = "The quality gate failed.";

export function isCodeStagePrompt(text: string): boolean {
  const value = text.trimStart();
  return value.startsWith(STAGE_PROMPT_PREFIX) || value.startsWith(QUALITY_RETRY_PREFIX);
}

export function codePartHasContent(part: CodePart): boolean {
  switch (part.type) {
    case "text":
      return !part.synthetic && !part.ignored && part.text.trim().length > 0;
    case "reasoning":
      return part.text.trim().length > 0;
    case "tool":
    case "patch":
    case "subtask":
    case "compaction":
    case "retry":
    case "file":
    case "agent":
      return true;
    default:
      return false;
  }
}

export function codeMessageHasContent(message: CodeMessageView): boolean {
  if (message.info.role === "assistant" && message.info.error) return true;
  if (message.parts.some(codePartHasContent)) return true;
  return (
    message.info.role === "assistant" &&
    codeMessageIsLive(message) &&
    message.parts.some((part) => part.type === "reasoning" && !part.time?.end)
  );
}

export function codeMessageIsLive(message: CodeMessageView): boolean {
  return message.info.role === "assistant" && !message.info.time.completed && !message.info.error;
}

export function codePartIsRunning(part: CodePart): boolean {
  if (part.type === "tool") return part.state.status === "pending" || part.state.status === "running";
  if (part.type === "reasoning") return !part.time?.end;
  return false;
}

export function codeBlocksHaveRunningPart(blocks: CodeAssistantBlock[]): boolean {
  return blocks.some((block) => {
    if (block.kind === "reasoning" || block.kind === "tool") {
      return codePartIsRunning(block.part);
    }
    return false;
  });
}

export function buildCodeAssistantBlocks(parts: CodePart[], live: boolean): CodeAssistantBlock[] {
  const blocks: CodeAssistantBlock[] = [];
  for (const part of parts) {
    switch (part.type) {
      case "text": {
        if (!codePartHasContent(part)) continue;
        const last = blocks[blocks.length - 1];
        if (last?.kind === "text") {
          blocks[blocks.length - 1] = {
            kind: "text",
            id: last.id,
            text: `${last.text}\n\n${part.text.trim()}`,
          };
          continue;
        }
        blocks.push({ kind: "text", id: part.id, text: part.text.trim() });
        continue;
      }
      case "reasoning": {
        if (!part.text.trim() && !(live && !part.time?.end)) continue;
        blocks.push({ kind: "reasoning", id: part.id, part });
        continue;
      }
      case "tool":
        blocks.push({ kind: "tool", id: part.id, part });
        continue;
      case "patch":
        blocks.push({ kind: "patch", id: part.id, part });
        continue;
      case "subtask":
        blocks.push({ kind: "subtask", id: part.id, part });
        continue;
      case "compaction":
        blocks.push({ kind: "compaction", id: part.id, part });
        continue;
      case "retry":
        blocks.push({ kind: "retry", id: part.id, part });
        continue;
      case "file":
        blocks.push({ kind: "file", id: part.id, part });
        continue;
      case "agent":
        blocks.push({ kind: "agent", id: part.id, part });
        continue;
      default:
        continue;
    }
  }
  return blocks;
}

export function codeTranscriptItems(
  view: CodeView,
  options: { brief?: string; hideStagePrompts?: boolean } = {},
): CodeTranscriptItem[] {
  const items: CodeTranscriptItem[] = [];
  const brief = options.brief?.trim();
  if (brief) {
    items.push({
      kind: "user",
      id: "rocko-code-brief",
      text: brief,
      attachments: [],
      created: 0,
    });
  }
  for (const message of view.messages) {
    if (message.info.role === "user") {
      const text = codeMessageText(message).trim();
      const attachments = message.parts.filter(
        (part): part is CodeFilePart => part.type === "file",
      );
      if (!text && attachments.length === 0) continue;
      if (options.hideStagePrompts && isCodeStagePrompt(text)) continue;
      items.push({
        kind: "user",
        id: message.info.id,
        text,
        attachments,
        created: message.info.time.created,
      });
      continue;
    }
    if (!codeMessageHasContent(message)) continue;
    items.push({
      kind: "assistant",
      id: message.info.id,
      message,
      created: message.info.time.created,
    });
  }
  return items;
}

export function codeTranscriptHasVisibleContent(items: CodeTranscriptItem[]): boolean {
  return items.some((item) => {
    if (item.kind === "user") {
      return item.text.trim().length > 0 || item.attachments.length > 0;
    }
    const blocks = buildCodeAssistantBlocks(item.message.parts, codeMessageIsLive(item.message));
    return (
      blocks.length > 0 ||
      Boolean(item.message.info.role === "assistant" && item.message.info.error)
    );
  });
}
