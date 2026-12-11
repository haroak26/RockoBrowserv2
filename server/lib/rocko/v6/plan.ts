import type { AgentDeliverable } from "@shared/rocko";
import { runDecision } from "../../liquid";
import {
  isCurrentEventsRequest,
  isFactualLookupRequest,
} from "../shared/intent";
import type { PipelineContext } from "../shared/types";
import { routeLocally } from "../v4/router";
import { skillCandidates, type V4Skill } from "../v4/skills";
import type { V4Plan } from "../v4/types";
import { v6PlanTimeoutMs, v6Thinking } from "./budget";
import type { V6Complexity, V6Lane, V6Move, V6Plan, V6TaskType } from "./types";
import { addUsage, readChoice } from "./utils";

const TASKS: V6TaskType[] = [
  "answer",
  "research",
  "create",
  "code",
  "plan",
  "message",
  "visual",
  "action",
];

const MOVES: V6Move[] = ["answer", "search", "fetch", "images", "tool"];

const TASK_ALIASES: Record<string, V6TaskType> = {
  simple: "answer",
  quick: "answer",
  question: "answer",
  explain: "answer",
  writing: "create",
  write: "create",
  document: "create",
  programming: "code",
  coding: "code",
  debug: "code",
  message: "message",
  email: "message",
  itinerary: "plan",
  checklist: "plan",
  roadmap: "plan",
  chart: "visual",
  dashboard: "visual",
  connector: "action",
  tool: "action",
};

const MOVE_ALIASES: Record<string, V6Move> = {
  websearch: "search",
  "web-search": "search",
  research: "search",
  lookup: "search",
  read: "fetch",
  url: "fetch",
  pictures: "images",
  photos: "images",
  image: "images",
  connector: "tool",
  mcp: "tool",
  direct: "answer",
  write: "answer",
};

function taskFromAnswer(answer: unknown): V6TaskType | null {
  const direct = readChoice(answer, TASKS) as V6TaskType | null;
  if (direct) return direct;
  const raw = readChoice(answer)?.toLowerCase().replace(/\s+/g, " ").trim();
  return raw ? (TASK_ALIASES[raw] ?? null) : null;
}

function moveFromAnswer(answer: unknown): V6Move | null {
  const direct = readChoice(answer, MOVES) as V6Move | null;
  if (direct) return direct;
  const raw = readChoice(answer)?.toLowerCase().replace(/\s+/g, "-").trim();
  return raw ? (MOVE_ALIASES[raw] ?? null) : null;
}

const TASK_CRITERIA: Record<V6TaskType, string> = {
  answer: "A direct answer, explanation or recommendation from knowledge.",
  research: "Current facts, news, sources, verification or an up-to-date answer.",
  create: "A written deliverable such as an article, brief, resume or slide copy.",
  code: "Working code, debugging, review or a technical implementation.",
  plan: "An itinerary, roadmap, schedule, checklist or step-by-step plan.",
  message: "A ready-to-send email, chat message or short note.",
  visual: "A chart, dashboard, scorecard or visual layout.",
  action: "Use a connected tool, connector, MCP server or API to do something.",
};

const MOVE_CRITERIA: Record<V6Move, string> = {
  answer: "Write the finished answer now without looking anything up.",
  search: "Search the public web before writing.",
  fetch: "Read a specific URL the user supplied before writing.",
  images: "Find images before writing.",
  tool: "Call a connected tool first.",
};

const QUERY_STOP_WORDS = new Set([
  "a","about","an","and","are","as","at","be","been","being","best","but","by",
  "can","could","did","do","does","for","from","give","had","has","have","how",
  "i","in","is","it","know","latest","many","much","my","need","new","now","of",
  "on","or","our","please","right","should","tell","that","the","their","these",
  "they","this","those","to","today","was","want","we","were","what","when","where",
  "which","who","why","will","with","would","you","your",
]);

export function cleanQuery(message: string): string {
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, " ")
    .replace(/[`*_#>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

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

function localTask(local: V4Plan): V6TaskType {
  if (local.lane === "action") return "action";
  if (local.format === "visual" || local.deliverable === "visual") return "visual";
  if (local.format === "code" || local.deliverable === "code") return "code";
  if (local.deliverable === "message") return "message";
  if (local.deliverable === "plan") return "plan";
  if (local.lane === "research" || local.lane === "images") return "research";
  if (
    local.deliverable === "document" ||
    local.deliverable === "slides" ||
    local.deliverable === "spreadsheet"
  ) {
    return "create";
  }
  return "answer";
}

function localMove(local: V4Plan): V6Move {
  if (local.explicitUrl) return "fetch";
  if (local.lane === "images") return "images";
  if (local.lane === "action") return "tool";
  if (local.lane === "research") return "search";
  return "answer";
}

function skillFromAnswer(
  answer: unknown,
  candidates: V4Skill[],
): V4Skill | null {
  const raw = readChoice(answer);
  if (!raw) return null;
  if (raw.toLowerCase() === "none") return null;
  const direct = candidates.find(
    (skill) =>
      skill.id === raw ||
      skill.id === raw.toLowerCase().replace(/\s+/g, "-") ||
      skill.label.toLowerCase() === raw.toLowerCase(),
  );
  if (direct) return direct;
  const numbered = /^skill[_-]?(\d+)$/i.exec(raw);
  if (numbered) {
    const index = Number.parseInt(numbered[1], 10) - 1;
    return candidates[index] ?? null;
  }
  return null;
}

function deliverableFor(
  task: V6TaskType,
  skill: V4Skill,
  local: V4Plan,
): AgentDeliverable {
  if (task === "visual") return "visual";
  if (task === "code") return "code";
  if (task === "message") return "message";
  if (task === "plan") return "plan";
  if (task === "action") {
    return local.deliverable === "answer" ? "answer" : local.deliverable;
  }
  if (task === "research") {
    return skill.output === "message" || skill.output === "code" ? "answer" : skill.output;
  }
  if (task === "create") {
    return skill.output === "answer" ? local.deliverable : skill.output;
  }
  return skill.output === "answer" ? local.deliverable : skill.output;
}

function laneFor(task: V6TaskType, move: V6Move): V6Lane {
  if (task === "action" || move === "tool") return "action";
  if (move === "images") return "images";
  if (task === "research" || move === "search" || move === "fetch") return "research";
  return "direct";
}

function complexityFor(local: V4Plan, task: V6TaskType): V6Complexity {
  if (task === "research" || task === "action" || task === "visual") {
    return local.complexity === "low" ? "medium" : local.complexity;
  }
  return local.complexity;
}

export interface V6PlanResult {
  plan: V6Plan;
  candidates: V4Skill[];
}

export async function planV6(input: {
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  ctx: PipelineContext;
}): Promise<V6PlanResult> {
  const local = routeLocally({
    message: input.message,
    history: input.history,
  });
  const candidates = skillCandidates(input.message, 8);
  const criteria: Record<string, string> = {};
  candidates.forEach((skill, index) => {
    criteria[`skill_${index + 1}`] = `${skill.label}: ${skill.description}`;
  });
  criteria.none = "No extra skill.";

  const timeSensitive =
    isCurrentEventsRequest(input.message, input.history) ||
    isFactualLookupRequest(input.message, input.history);

  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      conversation: input.history.slice(-4).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 500),
      })),
      local_plan: {
        task: localTask(local),
        move: localMove(local),
        skill: local.skill.label,
        deliverable: local.deliverable,
        format: local.format,
      },
    },
    questions: {
      task: {
        type: "choice",
        instructions:
          "Choose the single best task type for the user's request. Pick exactly one.",
        criteria: TASK_CRITERIA,
      },
      primary_skill: {
        type: "choice",
        instructions:
          "Choose the one primary skill that best fits the work. Pick exactly one.",
        criteria,
      },
      support_skill: {
        type: "choice",
        instructions:
          "Choose one useful supporting skill, or none when one skill is enough.",
        criteria,
      },
      first_move: {
        type: "choice",
        instructions:
          "Choose the single best first move. Answer immediately unless the work depends on current facts, a supplied link, images or a connected tool.",
        criteria: MOVE_CRITERIA,
      },
    },
    signal: input.ctx.signal,
    timeoutMs: v6PlanTimeoutMs(),
  }).catch(() => null);

  if (result) {
    input.ctx.metrics.decisionCalls += 1;
    addUsage(input.ctx, result.usage);
  } else {
    input.ctx.metrics.fallbackReasons.push("plan-decision-fallback");
  }

  const chosenTask = taskFromAnswer(result?.answers.task);
  const chosenSkill = readChoice(result?.answers.primary_skill);
  const chosenMove = moveFromAnswer(result?.answers.first_move);
  const task = chosenTask ?? localTask(local);
  const primary = skillFromAnswer(result?.answers.primary_skill, candidates) ?? local.skill;
  const support = skillFromAnswer(result?.answers.support_skill, candidates);
  const move = chosenMove ?? localMove(local);
  const source: V6Plan["source"] =
    chosenTask || chosenSkill || chosenMove ? "d1" : "fallback";

  const effectiveMove: V6Move =
    task === "action"
      ? "tool"
      : task === "research" && move === "answer" && !local.explicitUrl
        ? "search"
        : move;

  const deliverable = deliverableFor(task, primary, local);
  const format =
    deliverable === "visual" ? "visual" : deliverable === "code" ? "code" : "markdown";
  const complexity = complexityFor(local, task);
  const queries =
    effectiveMove === "search" || effectiveMove === "fetch"
      ? queriesFor(input.message, primary, timeSensitive)
      : [];

  const plan: V6Plan = {
    task,
    move: effectiveMove,
    lane: laneFor(task, effectiveMove),
    format,
    deliverable,
    skill: primary,
    supportingSkills:
      support && support.id !== primary.id ? [support] : [],
    queries,
    explicitUrl: local.explicitUrl,
    complexity,
    thinking: false,
    source,
    confidence: source === "d1" ? 0.82 : local.confidence,
  };
  plan.thinking = v6Thinking(plan);

  return { plan, candidates };
}
