import { runDecision } from "../../liquid";
import type { AgentDeliverable } from "@shared/rocko";
import {
  extractExplicitUrl,
  hasExplicitUrl,
  isCurrentEventsRequest,
  isExplicitVisualRequest,
  isFactualLookupRequest,
  isImageRequest,
} from "../shared/intent";
import type { AgentRoute, MarcoHistoryMessage, OutputFormat } from "../shared/events";
import { findV4Skill, rankSkills, V4_SKILLS, type V4Skill } from "./skills";
import { v4ArbiterTimeout } from "./budget";
import type { V4ArbiterResult, V4Complexity, V4Lane, V4Plan } from "./types";

const ACTIONS_PATTERN =
  /\b(?:mcp|connector|integration|use (?:the )?(?:tool|api)|call (?:the )?(?:tool|api)|create (?:a )?(?:notion|github|calendar|slack) (?:page|issue|event|message))\b/i;

const GREETING_PATTERN = /^(?:hi|hello|hey|thanks|thank you|ok|okay|good morning|good afternoon)\b/i;
const VAGUE_PATTERN =
  /^(?:help|fix|improve|make|do|change|update|write|what about|thoughts|ideas?|advice|recommend)\b/i;

const DELIVERABLES: AgentDeliverable[] = [
  "answer",
  "message",
  "document",
  "plan",
  "code",
  "visual",
  "slides",
  "spreadsheet",
];

const COMPLEXITIES: V4Complexity[] = ["low", "medium", "high"];

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function lower(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function readChoice(answer: unknown, allowed: readonly string[]): string | null {
  if (typeof answer === "string") {
    return allowed.includes(answer) ? answer : null;
  }
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  const record = answer as Record<string, unknown>;
  for (const candidate of [record.choice, record.value, record.label, record.answer]) {
    if (typeof candidate !== "string") continue;
    const cleaned = lower(candidate).replace(/\s+/g, "-");
    const match = allowed.find(
      (value) => value === candidate || value === cleaned || value === lower(candidate),
    );
    if (match) return match;
  }
  return null;
}

function readBoolean(answer: unknown, fallback: boolean): boolean {
  if (typeof answer === "boolean") return answer;
  if (typeof answer === "number") return answer >= 0.5;
  if (typeof answer === "string") {
    const value = lower(answer);
    if (["true", "yes", "1"].includes(value)) return true;
    if (["false", "no", "0"].includes(value)) return false;
  }
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    const score = record.noul ?? record.probability ?? record.confidence;
    if (typeof score === "number") return score >= 0.5;
    if (typeof record.choice === "string") {
      return ["true", "yes"].includes(lower(record.choice));
    }
    if (typeof record.boolean === "boolean") return record.boolean;
  }
  return fallback;
}

function complexityFor(text: string, historyCount: number): V4Complexity {
  const words = wordCount(text);
  if (words > 130 || text.length > 800) return "high";
  if (words > 36 || historyCount > 0) return "medium";
  return "low";
}

function cleanQuery(message: string): string {
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, " ")
    .replace(/[`*_#>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

const QUERY_STOP_WORDS = new Set([
  "a","about","an","and","are","as","at","be","been","being","best","but","by",
  "can","could","did","do","does","for","from","give","had","has","have","how",
  "i","in","is","it","know","latest","many","much","my","need","new","now","of",
  "on","or","our","please","right","should","tell","that","the","their","these",
  "they","this","those","to","today","was","want","we","were","what","when","where",
  "which","who","why","will","with","would","you","your",
]);

function keywordQuery(message: string): string {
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

function queriesFor(message: string, skill: V4Skill, timeSensitive: boolean): string[] {
  const clean = cleanQuery(message);
  const keywords = keywordQuery(message);
  const queries = new Set<string>();
  if (clean) queries.add(clean);
  if (keywords && keywords !== clean) queries.add(keywords);
  if (timeSensitive) {
    queries.add(`${keywords || clean} ${new Date().getFullYear()}`.trim().slice(0, 180));
  }
  if (skill.research && skill.id !== "research-brief") {
    queries.add(`${skill.label} ${keywords || clean}`.trim().slice(0, 180));
  }
  return [...queries].filter(Boolean).slice(0, 4);
}

function explicitSkill(message: string): V4Skill | null {
  const text = lower(message);
  if (
    /\b(?:write|draft|send|compose|reply|respond|forward)\b[^.!?]{0,40}\b(?:e-?mail|message)\b/.test(
      text,
    ) ||
    /\b(?:e-?mail)\b[^.!?]{0,24}\b(?:to|for)\b/.test(text)
  ) {
    return findV4Skill("email-writer") ?? null;
  }
  if (/\b(?:cover letter|job application)\b/.test(text)) {
    return findV4Skill("cover-letter") ?? null;
  }
  if (/\b(?:resume|cv)\b/.test(text)) {
    return findV4Skill("resume-writer") ?? null;
  }
  if (/\b(?:text message|slack|whatsapp|direct message|dm)\b/.test(text)) {
    return findV4Skill("message-writer") ?? null;
  }
  return null;
}

function inferredSkill(message: string): V4Skill {
  const explicit = explicitSkill(message);
  if (explicit) return explicit;
  const ranked = rankSkills(message, 3);
  return ranked[0]?.skill ?? findV4Skill("general-answer") ?? V4_SKILLS[0];
}

function formatFor(skill: V4Skill, visualRequest: boolean): OutputFormat {
  if (visualRequest || skill.output === "visual") return "visual";
  if (skill.output === "code") return "code";
  return "markdown";
}

function skillForDeliverable(
  message: string,
  deliverable: AgentDeliverable,
  current: V4Skill,
): V4Skill {
  if (current.output === deliverable) return current;
  const ranked = rankSkills(message, 5).map((entry) => entry.skill);
  return (
    ranked.find((skill) => skill.output === deliverable) ??
    V4_SKILLS.find((skill) => skill.output === deliverable) ??
    current
  );
}

export function routeLocally(input: {
  message: string;
  history: MarcoHistoryMessage[];
}): V4Plan {
  const text = input.message.trim();
  const skill = inferredSkill(text);
  const history = input.history.map((message) => ({
    role: message.role,
    content: message.content,
  }));
  const imageRequest = isImageRequest(text, history);
  const visualRequest = isExplicitVisualRequest(text, history);
  const explicitUrl = extractExplicitUrl(text);
  const timeSensitive =
    isCurrentEventsRequest(text, history) || isFactualLookupRequest(text, history);
  const actionRequest = ACTIONS_PATTERN.test(text);
  const words = wordCount(text);
  const vague =
    skill.id === "general-answer" &&
    words <= 8 &&
    VAGUE_PATTERN.test(text) &&
    !GREETING_PATTERN.test(text);
  const missingContext =
    input.history.length === 0 &&
    words <= 2 &&
    !GREETING_PATTERN.test(text) &&
    !imageRequest;
  const ambiguous =
    !imageRequest &&
    !actionRequest &&
    (vague ||
      missingContext ||
      (skill.id === "general-answer" &&
        words >= 14 &&
        /\b(?:this|that|it|stuff|thing|things)\b/i.test(text) &&
        !timeSensitive));

  let lane: V4Lane = "direct";
  if (imageRequest) lane = "images";
  else if (actionRequest) lane = "action";
  else if (explicitUrl || timeSensitive || skill.research) lane = "research";

  const format = formatFor(skill, visualRequest);
  let deliverable = skill.output;
  if (imageRequest) deliverable = "answer";
  else if (format === "visual") deliverable = "visual";
  else if (format === "code") deliverable = "code";
  const complexity = complexityFor(text, input.history.length);
  const effectiveSkill =
    lane === "research" &&
    timeSensitive &&
    !visualRequest &&
    !imageRequest &&
    skill.id === "explain-concept"
      ? findV4Skill("research-brief") ?? skill
      : skill;
  const confidence =
    effectiveSkill.id === "general-answer" ? (ambiguous ? 0.38 : 0.62) : 0.82;

  return {
    lane,
    format,
    deliverable,
    skill: effectiveSkill,
    needsSearch: lane === "research" || lane === "images",
    queries: queriesFor(text, skill, timeSensitive),
    explicitUrl,
    complexity,
    thinking: false,
    ambiguous,
    source: "heuristic",
    confidence,
  };
}

export function planRoute(plan: V4Plan): AgentRoute {
  if (plan.lane === "images") return "images";
  if (plan.lane === "research") return "web";
  return "direct";
}

export async function runArbiter(input: {
  message: string;
  history: MarcoHistoryMessage[];
  plan: V4Plan;
  signal: AbortSignal;
}): Promise<V4ArbiterResult | null> {
  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      plan: {
        lane: input.plan.lane,
        deliverable: input.plan.deliverable,
        skill: input.plan.skill.label,
      },
      conversation: input.history.slice(-4).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 500),
      })),
    },
    questions: {
      needs_search: {
        type: "noul",
        instructions:
          "Does this request need current or externally verifiable information from the web? Writing, planning, coding and general knowledge do not need a search.",
      },
      needs_tools: {
        type: "noul",
        instructions:
          "Does this request explicitly ask to use a connected tool, connector, MCP server, API or external action? Do not count web search.",
      },
      deliverable: {
        type: "choice",
        instructions:
          "Choose the best finished form for the user. Pick exactly one option.",
        criteria: {
          answer: "A direct answer or recommendation.",
          message: "A ready-to-send email or chat message.",
          document: "A document, brief or article.",
          plan: "A plan, checklist or schedule.",
          code: "Working code.",
          visual: "A chart, dashboard or visual layout.",
          slides: "A slide deck or presentation.",
          spreadsheet: "A table, budget or spreadsheet.",
        },
      },
      complexity: {
        type: "choice",
        instructions: "Choose how much work the finished result needs. Pick exactly one option.",
        criteria: {
          low: "Quick and straightforward.",
          medium: "A few constraints or steps.",
          high: "Multi-step, research-heavy or high-stakes.",
        },
      },
    },
    signal: input.signal,
    timeoutMs: v4ArbiterTimeout(),
  }).catch(() => null);
  if (!result) return null;

  const deliverable = readChoice(result.answers.deliverable, DELIVERABLES);
  const complexity = readChoice(result.answers.complexity, COMPLEXITIES);
  return {
    needsSearch: readBoolean(result.answers.needs_search, input.plan.needsSearch),
    needsTools: readBoolean(result.answers.needs_tools, input.plan.lane === "action"),
    deliverable: (deliverable as AgentDeliverable | null) ?? null,
    complexity: (complexity as V4Complexity | null) ?? null,
    usage: result.usage,
  };
}

export function applyArbiter(
  plan: V4Plan,
  arbiter: V4ArbiterResult,
  message: string,
): V4Plan {
  const next: V4Plan = { ...plan, source: "d1", confidence: 0.74 };
  if (arbiter.needsTools && plan.format !== "visual") next.lane = "action";
  else if (arbiter.needsSearch && plan.lane !== "images") next.lane = "research";

  if (arbiter.complexity) next.complexity = arbiter.complexity;

  if (arbiter.deliverable) {
    next.deliverable = arbiter.deliverable;
    next.skill = skillForDeliverable(message, arbiter.deliverable, plan.skill);
    if (arbiter.deliverable === "code") next.format = "code";
    else if (arbiter.deliverable === "visual") next.format = "visual";
    else if (next.format === "visual" || next.format === "code") {
      next.format = "markdown";
    }
  }
  if (next.lane === "action") next.needsSearch = false;
  else if (next.lane === "research" || next.lane === "images") next.needsSearch = true;
  return next;
}
