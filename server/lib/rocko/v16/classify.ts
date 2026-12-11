import type { ChatTurnInput } from "../shared/types";
import type { Lane } from "@shared/rocko-v16/events";
import { isContextualAppTurn } from "./context";

const ACTION =
  /\b(?:add|archive|book|buy|cancel|check|complete|convert|create|delete|download|draft|edit|email|fetch|find|forward|get|invite|list|look\s+up|make|move|open|order|post|put|read|remind|remove|reply|reserve|run|save|schedule|search|send|set|share|show|summari[sz]e|turn|update|upload|write)\b/i;
const APP =
  /\b(?:calendar|gmail|inbox|e-?mail|forward|reply|drive|docs?|sheets?|slides?|presentations?|decks?|pptx|powerpoint|keynote|spreadsheets?|notion|slack|github|figma|reddit|hacker\s*news|tasks?|to-?dos?|remind(?:er|ers)?|maps?|events?|meetings?)\b/i;
const LIVE =
  /\b(?:today|tonight|tomorrow|latest|current|now|news|weather|stock|price|score|game|release|who\s+is|what\s+happened|this\s+(?:week|month|year))\b/i;
const DIRECT_HINT =
  /^(?:hi|hey|hello|thanks|thank\s+you|good\s+(?:morning|afternoon|evening)|who\s+are\s+you|what\s+can\s+you\s+do)\b/i;
const CHAT =
  /\b(?:explain|compare|summari[sz]e|write|rewrite|draft|translate|brainstorm|outline|plan|code|debug|calculate|help\s+me\s+(?:think|write|plan))\b/i;

function hasUrl(text: string): boolean {
  return /https?:\/\/\S+/i.test(text);
}

export function classifyTurn(
  input: ChatTurnInput,
  latest: string,
): { lane: Lane; reason: string } {
  if (input.researchMode) return { lane: "work", reason: "research" };
  if ((input.attachments?.length ?? 0) > 0) return { lane: "work", reason: "attachments" };
  if (input.messages.some((message) => (message.attachments?.length ?? 0) > 0)) {
    if (/\b(?:that|this|the)\s+(?:file|image|document|pdf|attachment)\b/i.test(latest)) {
      return { lane: "work", reason: "historical-file" };
    }
  }
  if (hasUrl(latest)) return { lane: "work", reason: "url" };

  const connectors = input.connectors ?? [];
  const mcp = [...(input.mcpServers ?? []), ...(input.connectorMcpServers ?? [])];
  const skills = input.skillCapabilities ?? [];
  const appMention = APP.test(latest);
  const action = ACTION.test(latest);

  if (appMention && (action || connectors.length > 0 || mcp.length > 0)) {
    return { lane: "work", reason: "app-action" };
  }
  if (/^\s*\/[a-z]/i.test(latest)) return { lane: "work", reason: "command" };
  if (/\b(?:run|execute|terminal|sandbox|script|python|node|npm)\b/i.test(latest) && action) {
    return { lane: "work", reason: "code-action" };
  }
  if (LIVE.test(latest) && (action || /\?/.test(latest))) {
    return { lane: "work", reason: "live-facts" };
  }
  if (/\b(?:then|after\s+that|first|second|third|and\s+also)\b/i.test(latest) && action) {
    return { lane: "work", reason: "multi-step" };
  }
  if (skills.length > 0 && /\bskill\b/i.test(latest)) {
    return { lane: "work", reason: "skill" };
  }
  if (isContextualAppTurn(input, latest)) {
    return { lane: "work", reason: "context-followup" };
  }
  if (DIRECT_HINT.test(latest.trim())) return { lane: "direct", reason: "greeting" };
  if (CHAT.test(latest) && !APP.test(latest)) {
    return { lane: "direct", reason: "writing" };
  }
  if (latest.length < 220 && !action && !APP.test(latest)) {
    return { lane: "direct", reason: "chat" };
  }
  return { lane: "direct", reason: "fallback" };
}
