import type { ChatTurnMessage } from "../shared/types";
import {
  extractExplicitUrl,
  isCurrentEventsRequest,
  isFactualLookupRequest,
} from "../shared/intent";

const RESEARCH =
  /\b(latest|news|today|current|recent|this week|this month|202[4-9]|source|sources|research|look up|search|find out|market|report|price of|statistics|release|announced)\b/i;

export interface TurnSignals {
  explicitUrl: string | null;
  wordCount: number;
  /** The message or the thread context asks for live, checkable facts. */
  wantsLiveEvidence: boolean;
  /** A short follow-up that only makes sense against earlier turns. */
  isFollowUp: boolean;
}

export function detectSignals(
  message: string,
  history: ChatTurnMessage[] = [],
): TurnSignals {
  const text = message.trim();
  const priorUser = [...history].reverse().find((entry) => entry.role === "user")?.content ?? "";
  const words = text.split(/\s+/).filter(Boolean);
  const isFollowUp = words.length <= 6 && history.length > 0;
  // A short follow-up inherits its subject from the last user question, so
  // "what about the EU one?" routes like the turn it continues.
  const source = isFollowUp && priorUser ? `${priorUser} ${text}` : text;
  return {
    explicitUrl: extractExplicitUrl(text),
    wordCount: words.length,
    wantsLiveEvidence:
      isCurrentEventsRequest(source, history) ||
      isFactualLookupRequest(source, history) ||
      RESEARCH.test(source),
    isFollowUp,
  };
}

export function cleanQuery(message: string): string {
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, " ")
    .replace(/[`*_#>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export function queriesFor(input: {
  message: string;
  history: ChatTurnMessage[];
  signals: TurnSignals;
}): string[] {
  const base = cleanQuery(input.message);
  const queries = [base];
  if (input.signals.isFollowUp) {
    const priorUser = [...input.history].reverse().find(
      (entry) => entry.role === "user",
    )?.content;
    const subject = priorUser ? cleanQuery(priorUser) : "";
    // "what about Paris?" -> search "Paris" on its own and in the thread's
    // context, so the follow-up resolves against the earlier subject.
    if (subject && subject !== base) {
      queries.push(`${subject} ${base}`.slice(0, 180));
    }
  }
  return [...new Set(queries.filter(Boolean))].slice(0, 3);
}
