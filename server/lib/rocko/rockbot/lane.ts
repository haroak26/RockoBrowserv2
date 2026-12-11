import { runDecision } from "../../liquid";
import { readChoice, readConfidence } from "../shared/decision";
import { isContextualAppTurn } from "../v16/context";

export type RockbotLane = "quick" | "agentic";

export interface RockbotLaneInput {
  message: string;
  history?: {
    role: "user" | "assistant";
    content: string;
    attachments?: { name: string; kind?: string; type?: string }[];
  }[];
  attachments?: { name: string; kind?: string; type?: string }[];
  researchMode?: boolean;
  computerMode?: boolean;
}

export interface RockbotLaneDecision {
  lane: RockbotLane;
  source: "d1" | "local";
  reason: string;
  confidence: number | null;
  latencyMs: number;
}

const ACTION =
  /\b(?:add|archive|book|buy|cancel|check|complete|compose|convert|create|delete|download|draft|edit|email|export|fetch|find|forward|get|invite|list|look\s+up|make|move|open|order|post|publish|put|read|remind|remove|reply|reserve|respond|run|save|schedule|search|send|set|share|show|summari[sz]e|turn|update|upload|write)\b/i;

const APP =
  /\b(?:calendar|gmail|inbox(?:es)?|e-?mails?|mails?|mailbox(?:es)?|drive|docs?|sheets?|slides?|presentations?|decks?|pptx|powerpoint|keynote|spreadsheets?|notion|slack|github|figma|reddit|hacker\s*news|tasks?|to-?dos?|remind(?:er|ers)?|maps?|events?|meetings?)\b/i;

const APP_ACTION =
  /\b(?:send|reply|forward|read|check|open|list|search|find|look\s+up|schedule|book|invite|share|post|delete|remove|update|create|add|complete|cancel|move|archive|upload|download|fetch)\b/i;

const MAILBOX_ATTENTION =
  /\b(?:inbox|unread\s+(?:mail|e-?mails?|messages?))\b/i;

const MAILBOX_LOOKUP =
  /\b(?:any|important|new|recent|latest)\s+(?:mail|e-?mails?|messages?)\b/i;

const DRAFT =
  /\b(?:draft|compose|write|rewrite|reword|improve|polish|outline|brainstorm|give\s+me|put\s+together|make\s+(?:me\s+)?(?:a|an|the))\b/i;

const CREATIVE =
  /\b(?:story|stories|screenplay|script|poem|poetry|essay|blog|article|speech|letter|novel|chapter|scene|lyrics|song|caption|monologue|dialogue|joke|biography|memo|proposal)\b/i;

const WRITING =
  /\b(?:write|draft|compose|rewrite|reword|summari[sz]e|explain|compare|describe|translate|brainstorm|outline|brainstorm|plan)\b/i;

const LIVE =
  /\b(?:today|tonight|tomorrow|yesterday|latest|current|currently|now|news|weather|stock|price|score|game|release|who\s+is|what\s+happened|this\s+(?:week|month|year)|breaking)\b/i;

const RESEARCH =
  /\b(?:research|cite|citation|sources?|look\s+up|search(?:\s+the\s+web)?|browse|verify\s+online)\b/i;

const FILE_OR_EXEC =
  /\b(?:run|execute|test|debug|install|build|deploy|commit|push|npm|node|python|bash|shell|terminal|sandbox|repo(?:sitory)?|file|files|folder|directory|pdf|docx|xlsx|pptx|csv|download|upload|save\s+(?:it|this|the\s+\w+)\s+to|write\s+(?:it|this|that)\s+to\s+(?:a\s+)?file|export\s+(?:it|this|the\s+\w+))\b/i;

const COMPUTER =
  /\b(?:(?:use|open|control|drive|operate|take\s+over)\s+(?:a\s+|the\s+|your\s+)?(?:computer|browser|desktop)|in\s+(?:a|the)\s+browser|on\s+(?:a|the)\s+website|(?:click|type|fill|log\s*in|sign\s*in|navigate)\b[^.\n]{0,80}\b(?:browser|website|page))\b/i;

const DELIVERY =
  /\b(?:send|post|publish|share|schedule|book|invite|upload|submit|deliver|buy|order|reserve|pay|download)\b/i;

const ARTIFACT =
  /\b(?:slides?|slide\s*deck|deck|presentation|pptx|powerpoint|spreadsheet|document|pdf|image|picture|illustration|logo|diagram)\b/i;

const URL = /https?:\/\/\S+/i;

const MCP_OR_SETTINGS =
  /\b(?:mcp|model\s+context\s+protocol|connectors?|connected|connection|integrations?|api\s+key|settings?|account|configure|connect\s+to)\b/i;

const FIRST_PERSON =
  /\b(?:i|i'm|i’m|i've|i’ve|i'd|i’d|my|me|we|our)\b/i;

/** A request about the user's own records needs their data, whatever the app. */
const PERSONAL_RECORD =
  /\b(?:purchases?|bought|buy|orders?|ordered|receipts?|invoices?|payments?|paid|pay|paying|charges?|subscriptions?|renewals?|bookings?|reserved?|reservations?|refunds?|transactions?|statements?|domains?|accounts?|licen[cs]es?|memberships?)\b/i;

const DOMAIN_NAME =
  /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.(?:com|net|org|io|ai|dev|co|app|xyz|me|uk)\b/i;

const DOMAIN_STATUS =
  /\b(?:regist\w*|availab\w*|taken|owned?|owner|whois|dns|expir\w*|renew\w*)\b/i;

const MATH_EXPRESSION =
  /^(?=.*\d)(?=.*[+\-*/x×÷%^])\s*[\d\s().+\-*/x×÷%^]+\s*$/i;

const CONTINUATION =
  /^(?:continue|keep\s+going|more|another|again|one\s+more|next|shorter|longer|rewrite|reword|make\s+it|change\s+it|what\s+about|and\s+also|also\s+make)\b/i;

/** A short reaction to the previous turn that usually carries its topic. */
const FOLLOW_UP =
  /^(?:but|actually|well|no\b|still|already|it(?:'s|’s| is)|that(?:'s|’s| is)|this is)\b/i;

const GREETING =
  /^(?:hi|hey|hello|thanks|thank\s+you|good\s+(?:morning|afternoon|evening)|who\s+are\s+you|what\s+can\s+you\s+do)\b/i;

function contextualAppFollowUp(
  input: RockbotLaneInput,
  text: string,
): boolean {
  const messages = [
    ...(input.history ?? []).map((message) => ({
      role: message.role,
      content: message.content,
    })),
    { role: "user" as const, content: text },
  ];
  return isContextualAppTurn({ messages, clientKey: "" }, text);
}

function previousUserMessage(
  input: RockbotLaneInput,
): string {
  const messages = input.history ?? [];
  const latest = input.message.trim();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "user" || !message.content.trim()) continue;
    if (message.content.trim() === latest) continue;
    return message.content;
  }
  return "";
}

function baseLocal(input: RockbotLaneInput, text: string): RockbotLaneDecision {
  const trimmed = text.trim();
  const short = trimmed.length <= 220;
  const app = APP.test(trimmed);
  const action = ACTION.test(trimmed);
  const appAction = APP_ACTION.test(trimmed);
  const draft = DRAFT.test(trimmed);
  const creative = CREATIVE.test(trimmed);
  const writing = WRITING.test(trimmed);

  if (input.researchMode) {
    return { lane: "agentic", source: "local", reason: "research-mode", confidence: 1, latencyMs: 0 };
  }
  if (input.computerMode) {
    return { lane: "agentic", source: "local", reason: "computer-mode", confidence: 1, latencyMs: 0 };
  }
  if ((input.attachments?.length ?? 0) > 0) {
    return { lane: "agentic", source: "local", reason: "attachments", confidence: 1, latencyMs: 0 };
  }
  const recentImage = (input.history ?? []).some((message) =>
    (message.attachments ?? []).some((attachment) => attachment.kind === "image"),
  );
  if (recentImage && !GREETING.test(trimmed)) {
    return {
      lane: "agentic",
      source: "local",
      reason: "image-follow-up",
      confidence: 1,
      latencyMs: 0,
    };
  }
  if (URL.test(trimmed)) {
    return { lane: "agentic", source: "local", reason: "url", confidence: 1, latencyMs: 0 };
  }
  if (COMPUTER.test(trimmed)) {
    return { lane: "agentic", source: "local", reason: "computer", confidence: 1, latencyMs: 0 };
  }
  if (MCP_OR_SETTINGS.test(trimmed)) {
    return { lane: "agentic", source: "local", reason: "connectors", confidence: 1, latencyMs: 0 };
  }
  if (FILE_OR_EXEC.test(trimmed) && (action || /\b(?:run|execute|test|build|install|deploy)\b/i.test(trimmed))) {
    return { lane: "agentic", source: "local", reason: "file-or-exec", confidence: 1, latencyMs: 0 };
  }
  if (DELIVERY.test(trimmed) && !CREATIVE.test(trimmed)) {
    return { lane: "agentic", source: "local", reason: "delivery-action", confidence: 1, latencyMs: 0 };
  }
  if (
    ARTIFACT.test(trimmed) &&
    /\b(?:create|make|build|generate|prepare|design|turn)\b/i.test(trimmed) &&
    !CREATIVE.test(trimmed)
  ) {
    return { lane: "agentic", source: "local", reason: "artifact-tool", confidence: 1, latencyMs: 0 };
  }
  if (app && appAction) {
    if ((draft || writing) && !appAction) {
      return { lane: "quick", source: "local", reason: "email-draft", confidence: 1, latencyMs: 0 };
    }
    const drafting =
      draft &&
      !/\b(?:send|reply|forward|read|check|open|list|search|find|schedule|book|invite|share|delete|remove|update|create|add|complete|cancel|move|archive|upload|download|fetch)\b/i.test(
        trimmed,
      );
    if (drafting) {
      return { lane: "quick", source: "local", reason: "app-draft", confidence: 1, latencyMs: 0 };
    }
    return { lane: "agentic", source: "local", reason: "app-action", confidence: 1, latencyMs: 0 };
  }
  if (
    !creative &&
    (MAILBOX_ATTENTION.test(trimmed) ||
      (!draft && MAILBOX_LOOKUP.test(trimmed)))
  ) {
    return { lane: "agentic", source: "local", reason: "mailbox", confidence: 0.9, latencyMs: 0 };
  }
  if (
    !creative &&
    !draft &&
    FIRST_PERSON.test(trimmed) &&
    PERSONAL_RECORD.test(trimmed)
  ) {
    return { lane: "agentic", source: "local", reason: "personal-record", confidence: 1, latencyMs: 0 };
  }
  if (
    !creative &&
    DOMAIN_NAME.test(trimmed) &&
    DOMAIN_STATUS.test(trimmed)
  ) {
    return { lane: "agentic", source: "local", reason: "domain-status", confidence: 1, latencyMs: 0 };
  }
  if (RESEARCH.test(trimmed)) {
    return { lane: "agentic", source: "local", reason: "research", confidence: 1, latencyMs: 0 };
  }
  if (LIVE.test(trimmed) && !CREATIVE.test(trimmed)) {
    return { lane: "agentic", source: "local", reason: "live-facts", confidence: 1, latencyMs: 0 };
  }
  if (!creative && contextualAppFollowUp(input, trimmed)) {
    return { lane: "agentic", source: "local", reason: "context-follow-up", confidence: 1, latencyMs: 0 };
  }
  if (GREETING.test(trimmed)) {
    return { lane: "quick", source: "local", reason: "greeting", confidence: 1, latencyMs: 0 };
  }
  if (MATH_EXPRESSION.test(trimmed)) {
    return { lane: "quick", source: "local", reason: "math", confidence: 1, latencyMs: 0 };
  }
  if (creative || writing) {
    return { lane: "quick", source: "local", reason: creative ? "creative-writing" : "writing", confidence: 1, latencyMs: 0 };
  }
  if (short && !app && !appAction) {
    return { lane: "quick", source: "local", reason: "chat", confidence: 0.8, latencyMs: 0 };
  }
  return { lane: "agentic", source: "local", reason: "fallback", confidence: 0.4, latencyMs: 0 };
}

export function classifyRockbotLaneLocally(
  input: RockbotLaneInput,
): RockbotLaneDecision {
  const text = input.message.trim();
  if (!text) {
    return { lane: "agentic", source: "local", reason: "empty", confidence: 0.4, latencyMs: 0 };
  }
  const continuation = CONTINUATION.test(text);
  const followUp = FOLLOW_UP.test(text);
  if ((continuation || followUp) && text.length <= 120) {
    const previous = previousUserMessage(input);
    if (previous) {
      const inherited = baseLocal({ ...input, history: [] }, previous);
      if (continuation || inherited.lane === "agentic") {
        return {
          lane: inherited.lane,
          source: "local",
          reason: `${continuation ? "continuation" : "follow-up"}:${inherited.reason}`,
          confidence: inherited.confidence,
          latencyMs: 0,
        };
      }
    }
  }
  return baseLocal(input, text);
}

function d1Lane(
  input: RockbotLaneInput,
  timeoutMs: number,
): Promise<RockbotLaneDecision | null> {
  const startedAt = Date.now();
  return runDecision({
    state: {
      message: input.message.trim().slice(0, 3_000),
      conversation: (input.history ?? []).slice(-6).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 600),
      })),
      attachments: (input.attachments ?? []).slice(0, 4).map((attachment) => ({
        name: attachment.name,
        kind: attachment.kind ?? null,
        type: attachment.type ?? null,
      })),
      research_mode: input.researchMode === true,
      today: new Date().toISOString().slice(0, 10),
    },
    timeoutMs,
    questions: {
      lane: {
        type: "choice",
        instructions: [
          "Choose quick only when the request can be answered completely from the message, the conversation so far, or stable common knowledge, with no tools and no external data.",
          "Choose agentic when the answer depends on anything live or personal: the user's records, inbox, calendar, accounts, purchases, orders, receipts, bookings, subscriptions, files, connected apps, web facts, domain or availability checks, code execution or MCP/connector state.",
          "Questions about the user's own data are agentic even when they do not name the app.",
          "Use the conversation: if an earlier turn used an app or tool and the latest message follows up on it, choose agentic.",
          "Creative writing, stories, scripts, essays, poems, ordinary explanations, brainstorming and drafting a new email/message are quick.",
          "Sending, replying to, reading, checking or scheduling anything is agentic.",
        ].join(" "),
        criteria: {
          quick: "A self-contained writing, explanation, email draft or chat answer that needs no tools, external data or personal records.",
          agentic: "Needs a tool, connected app, personal records, current facts, web research, domain/status checks, files/sandbox, code execution or connector state.",
        },
      },
    },
  })
    .then((result): RockbotLaneDecision | null => {
      const choice = readChoice(result?.answers.lane, ["quick", "agentic"]);
      if (choice !== "quick" && choice !== "agentic") return null;
      return {
        lane: choice,
        source: "d1",
        reason: "model-decision",
        confidence: readConfidence(result?.answers.lane),
        latencyMs: Date.now() - startedAt,
      };
    })
    .catch(() => null);
}

export async function decideRockbotLane(
  input: RockbotLaneInput,
  options: {
    timeoutMs?: number;
    decide?: (input: RockbotLaneInput) => Promise<RockbotLaneDecision | null>;
  } = {},
): Promise<RockbotLaneDecision> {
  const local = classifyRockbotLaneLocally(input);
  // Clear-cut turns do not wait for the decision model. Only ambiguous local
  // results are arbitrated, so a slow decision endpoint cannot delay normal
  // writing, greetings or connected-app actions.
  if (local.confidence !== null && local.confidence >= 0.9) {
    return local;
  }
  const configured = Number.parseInt(
    process.env.ROCKBOT_DECISION_TIMEOUT_MS ?? "",
    10,
  );
  const timeoutMs = Math.max(
    10,
    Math.min(options.timeoutMs ?? (Number.isFinite(configured) ? configured : 900), 5_000),
  );
  const startedAt = Date.now();
  const decide = options.decide ?? ((value: RockbotLaneInput) => d1Lane(value, timeoutMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    let result: RockbotLaneDecision | null = null;
    try {
      result = await Promise.race([
        decide(input),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } catch {
      result = null;
    }
    if (result && (result.confidence === null || result.confidence >= 0.5)) {
      return result;
    }
    // An ambiguous quick answer silently drops tools and context. When the
    // decision model cannot settle it, prefer the agentic lane, where the
    // router can still answer directly without tools.
    if (local.lane === "quick") {
      return {
        lane: "agentic",
        source: "local",
        reason: result ? `${local.reason}:low-confidence` : `${local.reason}:ambiguous`,
        confidence: local.confidence,
        latencyMs: Date.now() - startedAt,
      };
    }
    return {
      ...local,
      latencyMs: Date.now() - startedAt,
      reason: result ? `${local.reason}:low-confidence` : local.reason,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
