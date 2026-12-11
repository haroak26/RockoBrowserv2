import type { ChatTurnMessage } from "../shared/types";
import {
  extractExplicitUrl,
  isCurrentEventsRequest,
  isExplicitVisualRequest,
  isFactualLookupRequest,
  isImageRequest,
} from "../shared/intent";
import type { V4Skill } from "../v4/skills";

const CODE_PATTERN =
  /\b(code|coding|program|script|function|class|bug|debug|stack trace|exception|typescript|javascript|python|react|node\.?js|sql|api|regex|refactor|npm|git|deploy|compile|unit test)\b/i;
const ACTION_PATTERN =
  /\b(?:mcp|connector|integration|use (?:the )?(?:tool|api)|call (?:the )?(?:tool|api)|create (?:a )?(?:notion|github|calendar|slack) (?:page|issue|event|message)|send (?:an? )?(?:email|message|invite)|book (?:a )?(?:meeting|flight|hotel|table)|schedule (?:a )?(?:meeting|call))\b/i;
const COMPARISON_PATTERN =
  /\b(compare|comparison|versus|vs\.?|which is better|pros and cons|trade-?offs?|side by side)\b/i;
const FACT_FILE_PATTERN =
  /\b(fact file|profile of|tell me about|facts about|biography|richest|net worth|overview of|history of|what is .{1,50} known for|who is .{1,70}\?)\b/i;
const POLITICAL_PATTERN =
  /\b(politic(?:s|al)?|election|democrat|republican|conservative|liberal|labour|tory|president|prime minister|senate|congress|parliament|policy|vote|immigration|abortion|gun control|climate policy)\b/i;
const HIGH_STAKES_PATTERN =
  /\b(medical advice|diagnos|symptom|medication|dosage|legal advice|lawsuit|contract law|investment advice|stock price|crypto|tax return|mortgage|suicid|kill myself|self[- ]?harm|overdose)\b/i;
const PLANNING_PATTERN =
  /\b(plan|roadmap|itinerary|schedule|timeline|launch|steps to|agenda|milestones|organize|prepare for|checklist)\b/i;
const MESSAGE_PATTERN =
  /\b(e-?mail|write to|reply to|respond to|message to|dm|slack|whatsapp|follow up|followup|outreach)\b/i;
const TRANSFORM_PATTERN =
  /\b(summarise|summarize|translation|translate|rewrite|proofread|extract|convert|paraphrase|shorten)\b/i;
const GREETING_PATTERN =
  /^(?:hi|hello|hey|thanks|thank you|ok|okay|good morning|good afternoon)\b/i;
const ATTACHMENT_PATTERN = /Attached files?:\s*([^\n]+)/i;

export interface V7Signals {
  explicitUrl: string | null;
  wordCount: number;
  timeSensitive: boolean;
  factualLookup: boolean;
  imageRequest: boolean;
  visualRequest: boolean;
  codeRequest: boolean;
  actionRequest: boolean;
  comparisonRequest: boolean;
  factFileRequest: boolean;
  politicalRequest: boolean;
  highStakesRequest: boolean;
  planningRequest: boolean;
  messageRequest: boolean;
  transformRequest: boolean;
  greeting: boolean;
  attachments: string[];
}

function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function attachmentNames(message: string): string[] {
  const match = ATTACHMENT_PATTERN.exec(message);
  if (!match) return [];
  return match[1]
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 8);
}

export function detectSignals(
  message: string,
  history: ChatTurnMessage[] = [],
): V7Signals {
  return {
    explicitUrl: extractExplicitUrl(message),
    wordCount: wordCount(message),
    timeSensitive:
      isCurrentEventsRequest(message, history) || isFactualLookupRequest(message, history),
    factualLookup: isFactualLookupRequest(message, history),
    imageRequest: isImageRequest(message, history),
    visualRequest: isExplicitVisualRequest(message, history),
    codeRequest: CODE_PATTERN.test(message),
    actionRequest: ACTION_PATTERN.test(message),
    comparisonRequest: COMPARISON_PATTERN.test(message),
    factFileRequest: FACT_FILE_PATTERN.test(message),
    politicalRequest: POLITICAL_PATTERN.test(message),
    highStakesRequest: HIGH_STAKES_PATTERN.test(message),
    planningRequest: PLANNING_PATTERN.test(message),
    messageRequest: MESSAGE_PATTERN.test(message),
    transformRequest: TRANSFORM_PATTERN.test(message),
    greeting: GREETING_PATTERN.test(message.trim()),
    attachments: attachmentNames(message),
  };
}

export function signalSummary(signals: V7Signals): Record<string, unknown> {
  return {
    explicit_url: signals.explicitUrl,
    word_count: signals.wordCount,
    time_sensitive: signals.timeSensitive,
    factual_lookup: signals.factualLookup,
    image_request: signals.imageRequest,
    visual_request: signals.visualRequest,
    code_request: signals.codeRequest,
    action_request: signals.actionRequest,
    comparison_request: signals.comparisonRequest,
    fact_file_request: signals.factFileRequest,
    political_request: signals.politicalRequest,
    high_stakes_request: signals.highStakesRequest,
    planning_request: signals.planningRequest,
    message_request: signals.messageRequest,
    transform_request: signals.transformRequest,
    attachments: signals.attachments,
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

export const QUERY_STOP_WORDS = new Set([
  "a","about","an","and","are","as","at","be","been","being","best","but","by",
  "can","could","did","do","does","for","from","give","had","has","have","how",
  "i","in","is","it","know","latest","many","much","my","need","new","now","of",
  "on","or","our","please","right","should","tell","that","the","their","these",
  "they","this","those","to","today","was","want","we","were","what","when","where",
  "which","who","why","will","with","would","you","your",
]);

export function keywordQuery(message: string): string {
  return cleanQuery(message)
    .split(/\s+/)
    .map((word) => word.replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, ""))
    .filter((word) => {
      const normalized = word.toLowerCase();
      return normalized.length > 1 && !QUERY_STOP_WORDS.has(normalized);
    })
    .slice(0, 10)
    .join(" ")
    .trim()
    .slice(0, 180);
}

export function queriesFor(
  message: string,
  skill: V4Skill,
  signals: V7Signals,
): string[] {
  const clean = cleanQuery(message);
  const keywords = keywordQuery(message);
  const queries = new Set<string>();
  if (clean) queries.add(clean);
  if (keywords && keywords !== clean) queries.add(keywords);
  if (signals.timeSensitive) {
    queries.add(`${keywords || clean} ${new Date().getFullYear()}`.trim().slice(0, 180));
  }
  if (signals.factFileRequest) {
    queries.add(`${keywords || clean} profile`.trim().slice(0, 180));
    queries.add(`${keywords || clean} official`.trim().slice(0, 180));
  }
  if (signals.politicalRequest) {
    queries.add(`${keywords || clean} perspectives`.trim().slice(0, 180));
    queries.add(`${keywords || clean} fact check`.trim().slice(0, 180));
  }
  if (skill.research && skill.id !== "research-brief") {
    queries.add(`${skill.label} ${keywords || clean}`.trim().slice(0, 180));
  }
  return [...queries].filter(Boolean).slice(0, 5);
}
