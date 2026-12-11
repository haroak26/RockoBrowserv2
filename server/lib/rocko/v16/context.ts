import type { ChatTurnInput } from "../shared/types";

const REFERENCE =
  /\b(?:they|them|their|he|she|his|her|it|that|this|those|any\s+(?:reply|response|update|news)|did\s+(?:they|he|she|it)|what\s+did|answer(?:ed|s)?|how\s+did|when\s+did|the\s+(?:event|meeting|invite|e-?mails?|reply|response|guest|task|file|doc|document|page|thread|messages?))\b/i;

const APP_DOMAIN =
  /\b(?:calendar|event|meeting|invite|guest|attendee|rsvp|e-?mails?|gmail|inbox|repl(?:y|ied|ies)|respond(?:ed|ing)?|response|messages?|threads?|tasks?|to-?dos?|files?|documents?|drive|sheets?|slides?|decks?|notion|slack|github|issues?|pull\s*requests?|repos?|repositories?)\b/i;

export function recentConversation(
  input: ChatTurnInput,
  limit = 6,
): { role: "user" | "assistant"; content: string }[] {
  return input.messages
    .slice(-limit)
    .filter((message) => message.content.trim().length > 0)
    .map((message) => ({ role: message.role, content: message.content.slice(0, 2_000) }));
}

export function recentConversationText(input: ChatTurnInput, limit = 6): string {
  return recentConversation(input, limit)
    .map((message) => `${message.role === "user" ? "User" : "Rocko"}: ${message.content}`)
    .join("\n");
}

export function isContextualFollowUp(latest: string): boolean {
  const text = latest.trim();
  if (!text || text.length > 240) return false;
  return REFERENCE.test(text);
}

export function hasRecentAppContext(input: ChatTurnInput): boolean {
  return input.messages
    .slice(-5, -1)
    .some((message) => APP_DOMAIN.test(message.content));
}

export function isContextualAppTurn(input: ChatTurnInput, latest: string): boolean {
  return isContextualFollowUp(latest) && hasRecentAppContext(input);
}

export function shouldRouteWithModel(input: ChatTurnInput, latest: string): boolean {
  if (input.messages.length < 2) return false;
  const apps = input.connectors?.length ?? 0;
  const mcp = (input.mcpServers?.length ?? 0) + (input.connectorMcpServers?.length ?? 0);
  if (apps === 0 && mcp === 0) return false;
  if (latest.trim().length > 160) return false;
  if (!hasRecentAppContext(input)) return false;
  if (
    /^(?:hi|hey|hello|thanks|thank\s+you|write|rewrite|translate|explain|compare|summari[sz]e|brainstorm|outline|tell\s+me\s+a\s+joke|haiku|poem|story)\b/i.test(
      latest.trim(),
    )
  ) {
    return false;
  }
  return isContextualFollowUp(latest) || latest.length <= 80;
}

export function followUpRouterPrompt(input: ChatTurnInput, latest: string): string {
  const apps = [
    ...(input.connectors ?? []),
    ...(input.mcpServers ?? []).map((server) => server.name),
    ...(input.connectorMcpServers ?? []).map((server) => server.name),
  ];
  return [
    "You route one turn of a chat with an assistant that can use the user's connected apps.",
    "Decide whether the latest message needs app actions or personal data from an app, or whether a normal chat answer is enough.",
    "Use work when the message refers to an earlier event, invite, email, thread, task, file or result that lives in an app, even if the app is not named.",
    "Use direct for greetings, general knowledge, writing, explanations, coding and opinions.",
    "",
    `CONNECTED APPS: ${apps.length > 0 ? apps.join(", ") : "none"}`,
    "",
    `RECENT CONVERSATION:\n${recentConversationText(input, 6)}`,
    "",
    `LATEST MESSAGE:\n${latest}`,
    "",
    'Return JSON only: {"lane":"work"|"direct","apps":["app name"]}. Use an empty apps array for direct.',
  ].join("\n");
}

export function parseRouterReply(
  text: string,
): { lane: "work" | "direct"; apps: string[] } | null {
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const lane = record.lane === "work" ? "work" : record.lane === "direct" ? "direct" : null;
    if (!lane) return null;
    const apps = Array.isArray(record.apps)
      ? record.apps
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    return { lane, apps };
  } catch {
    return null;
  }
}
