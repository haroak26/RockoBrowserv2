import type { ChatTurnMessage } from "../shared/types";
import {
  extractExplicitUrl,
  isCurrentEventsRequest,
  isFactualLookupRequest,
  isImageRequest,
} from "../shared/intent";
import type { V75Constraints, V75Signals, V75SkillId } from "./types";

export type { V75Signals };
import { compareOptions } from "./options";

const CODE =
  /\b(code|coding|program|script|function|class|bug|debug|stack trace|exception|typescript|javascript|python|react|node\.?js|sql|api|regex|refactor|npm|git|deploy|compile|unit test)\b/i;
const COMPARE =
  /\b(compare|comparison|versus|vs\.?|which is better|pros and cons|trade-?offs?|side by side)\b/i;
const FACT_FILE =
  /\b(fact file|profile of|tell me about|facts about|biography|richest|net worth|overview of|history of|what is .{1,50} known for|who is .{1,70}\?)\b/i;
const PLAN =
  /\b(plan|roadmap|itinerary|schedule|timeline|launch|steps to|agenda|milestones|organize|prepare for|checklist)\b/i;
const MESSAGE =
  /\b(e-?mail|write to|reply to|respond to|message to|dm|slack|whatsapp|follow up|followup|outreach)\b/i;
const TRANSFORM =
  /\b(summarise|summarize|translation|translate|rewrite|proofread|extract|convert|paraphrase|shorten)\b/i;
const RESEARCH =
  /\b(latest|news|today|current|recent|this week|this month|202[4-9]|source|sources|research|look up|search|find out|market|report)\b/i;
const EXPLAIN =
  /\b(explain|teach me|how (?:does|do|can|should)|why (?:does|do|is|are)|what causes|walk me through|help me understand)\b/i;
const ENTITY_SUBJECT =
  /^(?:[Ww]ho|[Ww]hat)\s+(?:is|are|was|were)\s+(?:(?:[Tt]he|[Aa]|[Aa]n)\s+)?[A-Z][a-z]/;
const GREETING =
  /^(?:hi|hello|hey|thanks|thank you|ok|okay|good morning|good afternoon)\b/i;
const POLITICAL =
  /\b(politic(?:s|al)?|election|democrat|republican|conservative|liberal|labour|tory|president|prime minister|senate|congress|parliament|policy|vote|immigration|abortion|gun control|climate policy)\b/i;
const HIGH_STAKES =
  /\b(medical advice|diagnos|symptom|medication|dosage|legal advice|lawsuit|contract law|investment advice|stock price|crypto|tax return|mortgage|suicid|kill myself|self[- ]?harm|overdose)\b/i;

function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export function detectSignals(
  message: string,
  history: ChatTurnMessage[] = [],
): V75Signals {
  return {
    explicitUrl: extractExplicitUrl(message),
    wordCount: countWords(message),
    timeSensitive:
      isCurrentEventsRequest(message, history) ||
      isFactualLookupRequest(message, history),
    imageRequest: isImageRequest(message, history),
    codeRequest: CODE.test(message),
    comparisonRequest: COMPARE.test(message),
    factFileRequest: FACT_FILE.test(message),
    planningRequest: PLAN.test(message),
    messageRequest: MESSAGE.test(message),
    transformRequest: TRANSFORM.test(message),
    researchRequest: RESEARCH.test(message),
    explainRequest: EXPLAIN.test(message),
    entitySubject: ENTITY_SUBJECT.test(message.trim()),
    politicalRequest: POLITICAL.test(message),
    highStakesRequest: HIGH_STAKES.test(message),
    greeting: GREETING.test(message.trim()),
    attachments: [],
  };
}

export function signalSummary(signals: V75Signals): Record<string, unknown> {
  return {
    explicit_url: signals.explicitUrl,
    word_count: signals.wordCount,
    time_sensitive: signals.timeSensitive,
    image_request: signals.imageRequest,
    code_request: signals.codeRequest,
    comparison_request: signals.comparisonRequest,
    fact_file_request: signals.factFileRequest,
    planning_request: signals.planningRequest,
    message_request: signals.messageRequest,
    transform_request: signals.transformRequest,
    research_request: signals.researchRequest,
    explain_request: signals.explainRequest,
    entity_subject: signals.entitySubject,
    political_request: signals.politicalRequest,
    high_stakes_request: signals.highStakesRequest,
    greeting: signals.greeting,
  };
}

export function isFastPath(input: {
  message: string;
  signals: V75Signals;
  attachmentCount: number;
}): boolean {
  if (input.attachmentCount > 0) return false;
  if (input.signals.explicitUrl) return false;
  if (input.signals.wordCount > 40) return false;
  if (input.signals.entitySubject) return false;
  return !(
    input.signals.timeSensitive ||
    input.signals.imageRequest ||
    input.signals.codeRequest ||
    input.signals.comparisonRequest ||
    input.signals.factFileRequest ||
    input.signals.planningRequest ||
    input.signals.messageRequest ||
    input.signals.transformRequest ||
    input.signals.researchRequest ||
    input.signals.explainRequest
  );
}

export function shortlistSkill(input: {
  message: string;
  signals: V75Signals;
}): V75SkillId {
  const { signals } = input;
  if (signals.factFileRequest) return "fact-file";
  if (signals.codeRequest) return "code";
  if (signals.comparisonRequest) return "compare";
  if (signals.planningRequest) return "plan";
  if (signals.messageRequest) return "write";
  if (signals.transformRequest) return "transform";
  if (signals.timeSensitive || signals.researchRequest || signals.explicitUrl) {
    return "research";
  }
  return "answer";
}

export function defaultShapeFor(skillId: V75SkillId): string {
  switch (skillId) {
    case "research":
      return "brief";
    case "fact-file":
      return "snapshot";
    case "compare":
      return "table";
    case "plan":
      return "steps";
    case "write":
      return "document";
    case "code":
      return "solution";
    case "transform":
      return "rewrite";
    default:
      return "direct";
  }
}

export function parseConstraints(message: string): V75Constraints {
  const budget =
    /\b(?:budget|spend|cost|under|up to|at most|no more than)\s*(?:of\s*)?([$£€]\s?\d[\d,.]*(?:\s?(?:k|m|thousand|million))?|\d[\d,.]*\s?(?:dollars|pounds|euros|usd|gbp|eur))\b/i.exec(
      message,
    );
  const deadline =
    /\b(?:by|before|due|deadline|on)\s+((?:today|tomorrow|tonight|next\s+\w+)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?)|(?:\d{4}-\d{2}-\d{2}))\b/i.exec(
      message,
    );
  const communication =
    /\b(?:e-?mail|write|reply|respond|message|dm|slack|whatsapp|note|letter)\b/i.test(
      message,
    );
  const recipient = communication
    ? /\b(?:to|for|email|write to|reply to|message)\s+(?:my\s+|our\s+|the\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/.exec(
        message,
      )
    : null;
  const length =
    /\b(\d{1,4}\s*(?:words?|characters?|chars?|sentences?|paragraphs?|pages?)|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:words?|sentences?|paragraphs?|pages?|bullet points?)\b/i.exec(
      message,
    );
  return {
    budget: budget?.[1]?.trim() ?? null,
    deadline: deadline?.[1]?.trim() ?? null,
    recipient: recipient?.[1]?.trim() ?? null,
    length: length?.[1]?.trim() ?? null,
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

export function queriesFor(message: string, signals: V75Signals): string[] {
  const base = cleanQuery(message);
  const queries = [base];
  if (signals.factFileRequest) {
    const entity = base
      .replace(
        /^(?:tell me about|who is|what is|facts about|profile of|overview of|history of)\s+/i,
        "",
      )
      .replace(/\?+$/, "")
      .trim();
    if (entity && entity !== base) queries.unshift(entity);
  }
  if (signals.comparisonRequest) {
    for (const option of compareOptions(message)) {
      queries.push(`${option} specifications review`);
    }
  }
  return [...new Set(queries.filter(Boolean))].slice(0, 4);
}
