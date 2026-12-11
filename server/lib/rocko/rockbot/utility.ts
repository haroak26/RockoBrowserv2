import { UTILITY_PROTOCOL_REPLY } from "@shared/protocols";

export const ROCKBOT_GREETING_REPLY =
  "Hey! What would you like to work on?";
export const ROCKBOT_THANKS_REPLY =
  "You’re welcome! What would you like to do next?";

export type RockbotUtilityVerdict =
  | { kind: "continue" }
  | { kind: "greeting"; reply: string }
  | { kind: "thanks"; reply: string }
  | { kind: "utility"; reply: string; reason: "noise" | "missing-context" };

export interface RockbotUtilityInput {
  message: string;
  history?: {
    role: "user" | "assistant";
    content: string;
    attachments?: unknown[];
  }[];
  attachments?: unknown[];
  researchMode?: boolean;
}

const GREETING =
  /^(?:hi+|hello+|hey+|yo|sup|gm|good\s+(?:morning|afternoon|evening))\b[\s,!.…—–-]*/i;
const GREETING_FILLER = /^(?:there|everyone|all|folks|team)\b[\s,!.…—–-]*/i;

const THANKS =
  /^(?:thanks|thank\s+you|thx|ty|cheers|appreciate\s+(?:it|that)|much\s+appreciated)\b[\s,!.…—–-]*/i;
const THANKS_FILLER =
  /^(?:(?:so|very)\s+much|a\s+lot|for\s+(?:that|this|it|the\s+help))\b[\s,!.…—–-]*/i;

const NOISE = new Set([
  "test",
  "testing",
  "ping",
  "asdf",
  "asdfasdf",
  "qwerty",
  "lol",
  "lmao",
  "blah",
  "blah blah",
  "....",
  "...",
  "ok",
  "okay",
  "k",
  "hmm",
  "huh",
  "what",
]);

const MATH_EXPRESSION = /^(?=.*\d)(?=.*[+\-*/x×÷%^])\s*[\d\s().+\-*/x×÷%^]+\s*$/i;
const URL = /https?:\/\/\S+/i;

const REFERENCE_ACTION =
  /\b(?:summari[sz]e|translate|rewrite|review|analy[sz]e|read|outline)\b/i;
const REFERENCE_OBJECT =
  /\b(?:this|that|the|an?)\s+(?:article|document|file|pdf|text|email|thread|link|page|screenshot|image|contract|resume|cv|report|paper)\b/i;

function normalized(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s.,!?;:—–-]+|[\s.,!?;:—–-]+$/g, "")
    .trim();
}

function stripPrefix(text: string, pattern: RegExp): string {
  return text.replace(pattern, "").trim();
}

function greetingVerdict(text: string): RockbotUtilityVerdict | null {
  if (!GREETING.test(text)) return null;
  let rest = stripPrefix(text, GREETING);
  if (GREETING_FILLER.test(rest)) rest = stripPrefix(rest, GREETING_FILLER);
  return normalized(rest).length === 0
    ? { kind: "greeting", reply: ROCKBOT_GREETING_REPLY }
    : null;
}

function thanksVerdict(text: string): RockbotUtilityVerdict | null {
  if (!THANKS.test(text)) return null;
  let rest = stripPrefix(text, THANKS);
  if (THANKS_FILLER.test(rest)) rest = stripPrefix(rest, THANKS_FILLER);
  return normalized(rest).length === 0
    ? { kind: "thanks", reply: ROCKBOT_THANKS_REPLY }
    : null;
}

function hasContent(input: RockbotUtilityInput, text: string): boolean {
  if ((input.attachments?.length ?? 0) > 0) return true;
  if (URL.test(text)) return true;
  if (/:\s*\S/.test(text)) return true;
  if (text.includes("\n") && text.length > 240) return true;
  for (const message of input.history ?? []) {
    if ((message.attachments?.length ?? 0) > 0) return true;
    if (URL.test(message.content)) return true;
    if (message.content.length > 240) return true;
  }
  return false;
}

function missingContext(input: RockbotUtilityInput, text: string): boolean {
  if (!REFERENCE_ACTION.test(text) || !REFERENCE_OBJECT.test(text)) return false;
  return !hasContent(input, text);
}

export function assessRockbotUtility(
  input: RockbotUtilityInput,
): RockbotUtilityVerdict {
  const text = input.message.trim();
  if (!text) {
    return {
      kind: "utility",
      reply: UTILITY_PROTOCOL_REPLY,
      reason: "noise",
    };
  }
  if (input.researchMode) return { kind: "continue" };

  const greeting = greetingVerdict(text);
  if (greeting) return greeting;
  const thanks = thanksVerdict(text);
  if (thanks) return thanks;

  if ((input.attachments?.length ?? 0) > 0) return { kind: "continue" };

  const compact = normalized(text);
  if (!compact) {
    return { kind: "utility", reply: UTILITY_PROTOCOL_REPLY, reason: "noise" };
  }
  if (MATH_EXPRESSION.test(text)) return { kind: "continue" };
  if (NOISE.has(compact)) {
    return { kind: "utility", reply: UTILITY_PROTOCOL_REPLY, reason: "noise" };
  }
  if (!/[\p{L}]/u.test(text)) {
    return { kind: "utility", reply: UTILITY_PROTOCOL_REPLY, reason: "noise" };
  }
  if (missingContext(input, text)) {
    return {
      kind: "utility",
      reply: UTILITY_PROTOCOL_REPLY,
      reason: "missing-context",
    };
  }
  return { kind: "continue" };
}
