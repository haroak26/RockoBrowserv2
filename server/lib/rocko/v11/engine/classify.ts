import type { TurnDepth, TurnMode } from "./types";

const AGENTIC_HINTS = [
  "news",
  "latest",
  "current",
  "today",
  "recent",
  "price",
  "weather",
  "release",
  "new model",
  "new models",
  "compare",
  "research",
  "source",
  "look up",
  "search",
  "verify",
  "fact check",
  "how much",
  "calculate",
];

const CHAT_ONLY =
  /^(?:hi|hey|hello|yo|sup|thanks|thank you|cheers|ok|okay|cool|nice|great|yes|no|gm|good (?:morning|afternoon|evening))[!,. ]*$/i;

const MATH = /\d\s*(?:\*\*|[+\-*/x×÷%])\s*\d|\b(?:times|plus|minus|divided by|percent of)\b/i;
const URL_PATTERN = /https?:\/\//i;
const THOROUGH_ASK =
  /\b(?:compare|comparison|versus|vs\.?|pros and cons|trade-?offs|analy[sz]e|analysis|review|breakdown|deep dive|which is better|should i (?:get|buy|use|pick)|best (?:options?|choices?)|alternatives?)\b/i;

/** Strong "facts may have changed" signals that require evidence. */
const FRESH_FACTS =
  /\b(?:latest|newest|current(?:ly)?|today|tonight|yesterday|this (?:week|month|year|morning)|recent(?:ly)?|news|release[sd]?|launch(?:ed|ing)?|announc(?:ed|ement)|price[sd]?|pricing|weather|stock|score|just (?:announced|released)|20\d\d)\b/i;

const MCP_ASK =
  /\b(?:mcp|connector|integration|notion|github|gitlab|calendar|gmail|outlook|slack|linear|jira|drive|dropbox|figma|airtable|asana|trello|resend|stripe|vercel|supabase|sentry|posthog|hubspot|salesforce|send (?:an? )?(?:email|message|invite)|create (?:a )?(?:page|issue|event|doc))\b/i;

const NUMBERED_ITEM = /^\s*(?:\d+[.)]|[-*•])\s+\S/;
const TYPED_WITH_INNER_CAPITALS = /\b[a-z]{2,}[A-Z][a-z]{2,}\b/;

export function classifyRequest(text: string): TurnMode | null {
  const trimmed = text.trim();
  if (URL_PATTERN.test(trimmed) || MATH.test(trimmed)) return "agentic";
  const lowered = trimmed.toLowerCase();
  if (AGENTIC_HINTS.some((hint) => lowered.includes(hint))) return "agentic";
  if (CHAT_ONLY.test(trimmed)) return "direct";
  return null;
}

/**
 * Stray input with no words at all ("232", "???", "!!!") cannot be a real
 * request. Math and URLs are exempt because they can be actionable without
 * prose. The decision model still gets the final say; this guard keeps the
 * writer from spending tokens when the decision service is unavailable.
 */
export function isLowSignal(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (URL_PATTERN.test(trimmed) || MATH.test(trimmed) || hasSuspiciousCasing(trimmed)) {
    return false;
  }
  return !/\p{L}/u.test(trimmed);
}

export function heuristicDepth(text: string): TurnDepth {
  return THOROUGH_ASK.test(text) ? "thorough" : "concise";
}

export function heuristicMode(text: string): TurnMode {
  const lowered = text.toLowerCase();
  return URL_PATTERN.test(text) ||
    MATH.test(text) ||
    AGENTIC_HINTS.some((hint) => lowered.includes(hint))
    ? "agentic"
    : "direct";
}

export function isChatOnly(text: string): boolean {
  return CHAT_ONLY.test(text.trim());
}

export function needsFreshFacts(text: string): boolean {
  return FRESH_FACTS.test(text);
}

export function mentionsMcp(text: string): boolean {
  return MCP_ASK.test(text);
}

export function hasSuspiciousCasing(text: string): boolean {
  return TYPED_WITH_INNER_CAPITALS.test(text);
}

function cleanTask(value: string): string {
  return value
    .replace(NUMBERED_ITEM, "")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .trim()
    .slice(0, 90);
}

/**
 * Deterministic multi-part splitter. Used as the fallback when the micro
 * brief is unavailable; the micro brief is better at natural-language
 * decomposition, this catches explicit lists and "and then" chains.
 */
export function deriveTasks(text: string): string[] {
  const seen = new Set<string>();
  const tasks: string[] = [];
  const push = (value: string) => {
    const task = cleanTask(value);
    if (task.length < 3) return;
    const key = task.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (tasks.length < 6) tasks.push(task);
  };

  const lines = text.split(/\n+/);
  const listLines = lines.filter((line) => NUMBERED_ITEM.test(line));
  if (listLines.length >= 2) {
    for (const line of listLines) push(line);
    return tasks;
  }

  const sentences = text
    .split(/(?<=[?.!])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const questions = sentences.filter((sentence) => sentence.endsWith("?"));
  if (questions.length >= 2) {
    for (const question of questions) push(question);
    return tasks;
  }

  const pieces = text
    .split(
      /\s*(?:;|,\s*and also\s+|\s+and also\s+|,\s*and then\s+|\s+and then\s+|\s+then\s+|\s+after that\s+|\s+finally\s+)\s*/i,
    )
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (pieces.length >= 2) {
    for (const piece of pieces) push(piece);
  }
  return tasks;
}

/**
 * Whether a turn is substantial enough to justify the tiny micro-brief call
 * (typo corrections + task ledger). Clear, short chat and simple direct
 * questions skip it entirely.
 */
export function needsMicroBrief(input: {
  text: string;
  classified: TurnMode | null;
  words: number;
}): boolean {
  const trimmed = input.text.trim();
  if (isChatOnly(trimmed) || isLowSignal(trimmed)) return false;
  if (hasSuspiciousCasing(trimmed)) return true;
  if (input.classified === "agentic") return true;
  if (deriveTasks(trimmed).length >= 2) return true;
  if (THOROUGH_ASK.test(trimmed)) return true;
  if (input.words >= 8) return true;
  if (input.classified === null) return true;
  return false;
}
