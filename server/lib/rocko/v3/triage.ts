import { runDecision } from "../../liquid";
import type {
  AgentRoute,
  OutputFormat,
  TriageAgentField,
  TriageAgentId,
  TriageAgentWireResult,
  TriageSummaryWire,
} from "../shared/events";
import {
  hasExplicitUrl,
  isCurrentEventsRequest,
  isFactualLookupRequest,
  isImageRequest,
  needsPremiseCheck,
} from "../shared/intent";
import {
  V3_SKILLS,
  findV3Skill,
  scoreSkill,
  skillCandidatesForTask,
  type V3Skill,
} from "./skills";

const TRIAGE_TIMEOUT_MS = (() => {
  const parsed = Number.parseInt(
    (process.env.ROCKO_TRIAGE_TIMEOUT_MS ?? "").trim(),
    10,
  );
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 60_000
    ? parsed
    : 12_000;
})();

export const TRIAGE_AGENT_LABELS: Record<TriageAgentId, string> = {
  task: "Task agent",
  skill: "Skill agent",
  research: "Research agent",
  writer: "Writer agent",
  verifier: "Verifier agent",
};

const WORK_KINDS = [
  { id: "write", label: "Write", description: "produce new content" },
  { id: "edit", label: "Edit", description: "improve existing content" },
  { id: "research", label: "Research", description: "find and synthesize information" },
  { id: "analyze", label: "Analyze", description: "interpret data or compare options" },
  { id: "plan", label: "Plan", description: "build a plan, schedule or roadmap" },
  { id: "code", label: "Code", description: "write, fix or review code" },
  { id: "decide", label: "Decide", description: "make a recommendation" },
  { id: "explain", label: "Explain", description: "teach or answer a question" },
  { id: "other", label: "Other", description: "another kind of work" },
] as const;

type WorkKind = (typeof WORK_KINDS)[number];

const DELIVERY_KINDS = [
  { id: "message", label: "Message", description: "an email, DM or short message" },
  { id: "document", label: "Document", description: "a document, brief or article" },
  { id: "plan", label: "Plan", description: "a plan, checklist or schedule" },
  { id: "code", label: "Code", description: "working code or a technical explanation" },
  { id: "visual", label: "Visual", description: "a chart, table or visual layout" },
  { id: "slides", label: "Slides", description: "a slide deck or presentation" },
  { id: "spreadsheet", label: "Spreadsheet", description: "a table, budget or model" },
  { id: "answer", label: "Answer", description: "a direct answer or recommendation" },
] as const;

type DeliveryKind = (typeof DELIVERY_KINDS)[number];

const COMPLEXITY_KINDS = [
  { id: "low", label: "Low", description: "quick and straightforward" },
  { id: "medium", label: "Medium", description: "a few constraints or steps" },
  { id: "high", label: "High", description: "multi-step, high-stakes or research-heavy" },
] as const;

type Complexity = (typeof COMPLEXITY_KINDS)[number];

const STRUCTURE_KINDS = [
  { id: "direct", label: "Direct", description: "a tight answer in one or two short paragraphs" },
  {
    id: "sections",
    label: "Sections",
    description: "headed sections like a document, article or brief",
  },
  { id: "steps", label: "Steps", description: "numbered steps, phases or a checklist" },
  {
    id: "timeline",
    label: "Timeline",
    description: "a day-by-day, week-by-week or milestone schedule",
  },
  {
    id: "comparison",
    label: "Comparison",
    description: "side-by-side criteria in a table with a recommendation",
  },
  {
    id: "slides",
    label: "Slides",
    description: "slide-by-slide copy with one idea per slide",
  },
  { id: "code", label: "Code", description: "fenced, complete, runnable code with short notes" },
  { id: "message", label: "Message", description: "an email or chat message with the right sign-off" },
  { id: "table", label: "Table", description: "a data table, budget or spreadsheet-style layout" },
] as const;

type Structure = (typeof STRUCTURE_KINDS)[number];

function lower(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function has(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

function findOption<T extends { id: string }>(
  options: readonly T[],
  id: string | null,
  fallback: T,
): T {
  return (id && options.find((option) => option.id === id)) || fallback;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readChoice(
  answer: unknown,
  allowed: readonly string[],
): { choice: string; confidence: number | null } | null {
  if (typeof answer === "string") {
    return allowed.includes(answer) ? { choice: answer, confidence: null } : null;
  }
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  const record = answer as Record<string, unknown>;
  const candidates = [record.choice, record.value, record.label, record.answer];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const cleaned = lower(candidate).replace(/\s+/g, "-");
    const match = allowed.find(
      (id) => id === candidate || id === cleaned || id === lower(candidate),
    );
    if (match) {
      return {
        choice: match,
        confidence: numberOrNull(record.confidence ?? record.probability),
      };
    }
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
    const score = numberOrNull(record.noul ?? record.probability ?? record.confidence);
    if (score !== null) return score >= 0.5;
    if (typeof record.choice === "string") {
      return ["true", "yes"].includes(lower(record.choice));
    }
    if (typeof record.boolean === "boolean") return record.boolean;
  }
  return fallback;
}

export function readProbability(answer: unknown): number | null {
  if (typeof answer === "number" && Number.isFinite(answer)) return answer;
  if (typeof answer === "boolean") return answer ? 1 : 0;
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    const score = numberOrNull(
      record.noul ?? record.probability ?? record.confidence ?? record.score,
    );
    if (score !== null) return score;
    if (typeof record.boolean === "boolean") return record.boolean ? 1 : 0;
    if (typeof record.choice === "string") {
      return ["true", "yes"].includes(lower(record.choice)) ? 1 : 0;
    }
  }
  return null;
}

export function readScore(answer: unknown): number | null {
  if (typeof answer === "number" && Number.isFinite(answer)) return answer;
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    return numberOrNull(record.score ?? record.value ?? record.noul);
  }
  return null;
}

function choiceQuestion(
  instructions: string,
  options: readonly { id: string; label: string; description: string }[],
): Record<string, unknown> {
  return {
    type: "choice",
    instructions: `${instructions} Pick exactly one option.`,
    criteria: Object.fromEntries(
      options.map((option) => [option.id, `${option.label}: ${option.description}.`]),
    ),
  };
}

function boolQuestion(
  instructions: string,
  trueText: string,
  falseText: string,
): Record<string, unknown> {
  return {
    type: "noul",
    instructions,
    criteria: { true: trueText, false: falseText },
  };
}

function confidenceOr(value: number | null, fallback: number): number {
  if (value === null) return fallback;
  return Math.max(0, Math.min(1, value));
}

function field(label: string, value: string): TriageAgentField {
  return { label, value };
}

interface AgentRun<T> {
  agent: TriageAgentWireResult;
  usage: unknown;
  data: T;
}

export interface TaskAgentData {
  work: WorkKind;
  delivery: DeliveryKind;
  complexity: Complexity;
  structure: Structure;
  route: AgentRoute;
  format: OutputFormat;
  searchDepth: number;
  thinking: boolean;
  verifyPremise: boolean;
  needsResearch: boolean;
  needsClarification: boolean;
}

export interface SkillAgentData {
  skill: V3Skill;
  candidates: V3Skill[];
}

function heuristicWork(text: string): WorkKind {
  if (has(text, /\b(debug|bug|stack trace|exception|crash|not working|fix this code|refactor)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "code")!;
  }
  if (has(text, /\b(sql|query|database|postgres|mysql)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "code")!;
  }
  if (has(text, /\b(code|script|function|component|api|typescript|python|javascript)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "code")!;
  }
  if (has(text, /\b(proofread|edit|rewrite|shorten|tighten|improve this)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "edit")!;
  }
  if (has(text, /\b(research|look up|find sources|latest|current|news|market)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "research")!;
  }
  if (has(text, /\b(analys[ez]e|analysis|compare|evaluate|data|statistics|benchmark)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "analyze")!;
  }
  if (has(text, /\b(plan|schedule|roadmap|itinerary|budget|agenda|timeline|milestone)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "plan")!;
  }
  if (has(text, /\b(should i|decide|choose|recommend|worth it)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "decide")!;
  }
  if (has(text, /\b(explain|what is|how does|why does|teach me|meaning of)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "explain")!;
  }
  if (has(text, /\b(write|draft|compose|create|make)\b/)) {
    return WORK_KINDS.find((entry) => entry.id === "write")!;
  }
  return WORK_KINDS.find((entry) => entry.id === "other")!;
}

function deliveryForWork(work: WorkKind): DeliveryKind {
  switch (work.id) {
    case "code":
      return DELIVERY_KINDS.find((entry) => entry.id === "code")!;
    case "plan":
      return DELIVERY_KINDS.find((entry) => entry.id === "plan")!;
    case "write":
      return DELIVERY_KINDS.find((entry) => entry.id === "message")!;
    case "edit":
    case "research":
    case "analyze":
      return DELIVERY_KINDS.find((entry) => entry.id === "document")!;
    case "decide":
    case "explain":
    case "other":
    default:
      return DELIVERY_KINDS.find((entry) => entry.id === "answer")!;
  }
}

function heuristicComplexity(text: string, historyCount: number): Complexity {
  if (text.length > 800 || text.split(/\s+/).length > 130) {
    return COMPLEXITY_KINDS.find((entry) => entry.id === "high")!;
  }
  if (text.length > 220 || historyCount > 0) {
    return COMPLEXITY_KINDS.find((entry) => entry.id === "medium")!;
  }
  return COMPLEXITY_KINDS.find((entry) => entry.id === "low")!;
}

function needsResearchFallback(text: string, work: WorkKind): boolean {
  return (
    work.id === "research" ||
    has(text, /\b(latest|current|today|news|price|market|weather|release|schedule|ranking)\b/)
  );
}

function needsClarificationFallback(text: string, historyCount: number): boolean {
  if (historyCount > 0) return false;
  const words = text.trim().split(/\s+/).filter(Boolean);
  return (
    words.length <= 3 &&
    has(text, /^(fix|help|do|make|write|change|update|improve|it|this|that)\b/)
  );
}

function heuristicStructure(
  text: string,
  work: WorkKind,
  delivery: DeliveryKind,
): Structure {
  if (delivery.id === "code" || work.id === "code") {
    return STRUCTURE_KINDS.find((entry) => entry.id === "code")!;
  }
  if (delivery.id === "message") {
    return STRUCTURE_KINDS.find((entry) => entry.id === "message")!;
  }
  if (delivery.id === "slides") {
    return STRUCTURE_KINDS.find((entry) => entry.id === "slides")!;
  }
  if (delivery.id === "spreadsheet" || delivery.id === "visual") {
    return STRUCTURE_KINDS.find((entry) => entry.id === "table")!;
  }
  if (
    work.id === "analyze" &&
    has(text, /\b(compare|comparison|versus|vs|tradeoffs|pros and cons|which is better)\b/)
  ) {
    return STRUCTURE_KINDS.find((entry) => entry.id === "comparison")!;
  }
  if (
    has(text, /\b(itinerary|day by day|day-by-day|schedule|timeline|roadmap|week by week|week-by-week|milestone)\b/)
  ) {
    return STRUCTURE_KINDS.find((entry) => entry.id === "timeline")!;
  }
  if (delivery.id === "plan") {
    return STRUCTURE_KINDS.find((entry) => entry.id === "steps")!;
  }
  if (delivery.id === "document" || work.id === "write" || work.id === "edit") {
    return STRUCTURE_KINDS.find((entry) => entry.id === "sections")!;
  }
  return STRUCTURE_KINDS.find((entry) => entry.id === "direct")!;
}

function historyMessages(history: string[]): { role: "user"; content: string }[] {
  return history.slice(-4).map((content) => ({ role: "user" as const, content }));
}

function heuristicRoute(
  text: string,
  history: string[],
  work: WorkKind,
  needsResearch: boolean,
): AgentRoute {
  if (isImageRequest(text, historyMessages(history))) return "images";
  if (
    needsResearch ||
    work.id === "research" ||
    hasExplicitUrl(text) ||
    isCurrentEventsRequest(text, historyMessages(history)) ||
    isFactualLookupRequest(text, historyMessages(history))
  ) {
    return "web";
  }
  return "direct";
}

function heuristicFormat(delivery: DeliveryKind, work: WorkKind): OutputFormat {
  if (delivery.id === "code" || work.id === "code") return "code";
  if (delivery.id === "visual") return "visual";
  return "markdown";
}

function heuristicSearchDepth(
  complexity: Complexity,
  needsResearch: boolean,
  work: WorkKind,
): number {
  if (!needsResearch && work.id !== "research") return 0;
  if (complexity.id === "high" || work.id === "research") return 3;
  if (complexity.id === "medium") return 2;
  return 1;
}

function heuristicThinking(
  text: string,
  work: WorkKind,
  complexity: Complexity,
): boolean {
  if (work.id === "code" || work.id === "research" || work.id === "analyze") return true;
  if (complexity.id !== "low") return true;
  return text.split(/\s+/).filter(Boolean).length > 60;
}

function localSkillConfidence(message: string, skill: V3Skill): number {
  if (skill.id === "general-answer") return 0.4;
  return Math.min(0.9, 0.38 + Math.max(0, scoreSkill(message, skill)) / 28);
}

function executionState(input: TriageAgentInput) {
  return {
    message: input.message.trim().slice(0, 6_000),
    today: new Date().toISOString().slice(0, 10),
    conversation: input.history.slice(-4).map((content) => content.slice(0, 600)),
  };
}

export interface TriageAgentInput {
  message: string;
  history: string[];
  signal: AbortSignal;
}

export async function runTaskAgent(
  input: TriageAgentInput,
): Promise<AgentRun<TaskAgentData>> {
  const started = Date.now();
  const text = lower(input.message);
  let work = heuristicWork(text);
  let delivery = deliveryForWork(work);
  let complexity = heuristicComplexity(input.message, input.history.length);
  let structure = heuristicStructure(text, work, delivery);
  let needsResearch = needsResearchFallback(text, work);
  let needsClarification = needsClarificationFallback(text, input.history.length);
  let thinking = heuristicThinking(text, work, complexity);
  let verifyPremise =
    needsPremiseCheck(input.message, historyMessages(input.history)) ||
    has(text, /\b(is it true|fact check|fact-check|i heard|reportedly|according to)\b/);
  let confidence: number | null = null;
  let source: "d1" | "heuristic" = "heuristic";
  let usage: unknown = null;

  try {
    const result = await runDecision({
      state: executionState(input),
      questions: {
        work: choiceQuestion(
          "Choose the primary kind of work the latest user message requires.",
          WORK_KINDS,
        ),
        delivery: choiceQuestion(
          "Choose the best form for the finished output.",
          DELIVERY_KINDS,
        ),
        complexity: choiceQuestion(
          "Choose how much effort and reasoning the finished work will need.",
          COMPLEXITY_KINDS,
        ),
        structure: choiceQuestion(
          "Choose the structure that will make the finished work easiest to use.",
          STRUCTURE_KINDS,
        ),
        needs_research: boolQuestion(
          "Does completing this task require current or externally verifiable information?",
          "The task needs web research, current facts or external sources.",
          "The task can be completed from the message, conversation and general knowledge.",
        ),
        needs_clarification: boolQuestion(
          "Is the request too ambiguous to start without asking one short clarifying question?",
          "A critical detail is missing and the work cannot proceed without it.",
          "The request has enough context to start; reasonable assumptions can cover gaps.",
        ),
        verify_premise: boolQuestion(
          "Does the message state a checkable fact, number, date or claim that should be verified before the answer builds on it?",
          "The message makes a checkable factual claim that shapes the answer.",
          "The message has no external factual claim that needs checking.",
        ),
        needs_thinking: boolQuestion(
          "Would a deeper internal reasoning pass materially improve the finished work?",
          "The task needs multi-step reasoning, analysis, coding, planning or careful tradeoffs.",
          "The task is short and straightforward enough to answer in one pass.",
        ),
      },
      signal: input.signal,
      timeoutMs: TRIAGE_TIMEOUT_MS,
    });
    if (result) {
      usage = result.usage;
      const workPick = readChoice(
        result.answers.work,
        WORK_KINDS.map((entry) => entry.id),
      );
      const deliveryPick = readChoice(
        result.answers.delivery,
        DELIVERY_KINDS.map((entry) => entry.id),
      );
      const complexityPick = readChoice(
        result.answers.complexity,
        COMPLEXITY_KINDS.map((entry) => entry.id),
      );
      const structurePick = readChoice(
        result.answers.structure,
        STRUCTURE_KINDS.map((entry) => entry.id),
      );
      if (workPick) work = findOption(WORK_KINDS, workPick.choice, work);
      if (deliveryPick) {
        delivery = findOption(DELIVERY_KINDS, deliveryPick.choice, delivery);
      }
      if (complexityPick) {
        complexity = findOption(COMPLEXITY_KINDS, complexityPick.choice, complexity);
      }
      if (structurePick) {
        structure = findOption(STRUCTURE_KINDS, structurePick.choice, structure);
      }
      needsResearch = readBoolean(result.answers.needs_research, needsResearch);
      needsClarification = readBoolean(
        result.answers.needs_clarification,
        needsClarification,
      );
      verifyPremise = readBoolean(result.answers.verify_premise, verifyPremise);
      thinking = readBoolean(result.answers.needs_thinking, thinking);
      confidence = workPick?.confidence ?? deliveryPick?.confidence ?? null;
      source =
        workPick || deliveryPick || complexityPick || structurePick
          ? "d1"
          : "heuristic";
    }
  } catch {
    // Keep the local task plan.
  }

  const route = heuristicRoute(text, input.history, work, needsResearch);
  const format = heuristicFormat(delivery, work);
  const searchDepth = heuristicSearchDepth(complexity, needsResearch, work);

  return {
    usage,
    data: {
      work,
      delivery,
      complexity,
      structure,
      route,
      format,
      searchDepth,
      thinking,
      verifyPremise,
      needsResearch,
      needsClarification,
    },
    agent: {
      id: "task",
      label: TRIAGE_AGENT_LABELS.task,
      status: "done",
      source,
      latencyMs: Date.now() - started,
      headline:
        work.label === delivery.label
          ? work.label
          : `${work.label} · ${delivery.label}`,
      detail:
        complexity.id === "high"
          ? "A multi-step task. The skill agent should choose a skill that can plan before writing."
          : complexity.id === "medium"
            ? "A focused task with a few constraints to respect."
            : "A short task that can be completed in one pass.",
      confidence: confidenceOr(confidence, 0.58),
      fields: [
        field("Work", work.label),
        field("Output", delivery.label),
        field("Effort", complexity.label),
        field("Structure", structure.label),
        field("Research", needsResearch ? "Yes" : "No"),
        field("Clarify", needsClarification ? "Yes" : "No"),
      ],
    },
  };
}

export async function runSkillAgent(
  input: TriageAgentInput,
  task: TaskAgentData,
): Promise<AgentRun<SkillAgentData>> {
  const started = Date.now();
  const candidates = skillCandidatesForTask(input.message, {
    work: task.work.id,
    delivery: task.delivery.id,
  });
  let skill = candidates[0];
  let confidence = localSkillConfidence(input.message, skill);
  let source: "d1" | "heuristic" = "heuristic";
  let usage: unknown = null;

  try {
    const result = await runDecision({
      state: {
        ...executionState(input),
        task: {
          work: task.work.id,
          workLabel: task.work.label,
          output: task.delivery.id,
          outputLabel: task.delivery.label,
          complexity: task.complexity.id,
          needsResearch: task.needsResearch,
          needsClarification: task.needsClarification,
        },
      },
      questions: {
        skill: choiceQuestion(
          [
            "Choose the single best skill to complete the task chosen by the task agent.",
            `The task agent chose work="${task.work.label}" and output="${task.delivery.label}".`,
            "The skill must fit that task; use the message only for the specifics.",
            "Do not pick a skill that contradicts the task agent's work or output.",
            "Choose general-answer only when no specialised skill fits the task.",
          ].join(" "),
          candidates.map((candidate) => ({
            id: candidate.id,
            label: candidate.label,
            description: candidate.description,
          })),
        ),
      },
      signal: input.signal,
      timeoutMs: TRIAGE_TIMEOUT_MS,
    });
    if (result) {
      usage = result.usage;
      const pick = readChoice(
        result.answers.skill,
        candidates.map((candidate) => candidate.id),
      );
      if (pick) {
        skill = findV3Skill(pick.choice) ?? skill;
        confidence = confidenceOr(pick.confidence, confidence);
        source = "d1";
      }
    }
  } catch {
    // The local task-aware ranking keeps stage 1 working.
  }

  return {
    usage,
    data: { skill, candidates },
    agent: {
      id: "skill",
      label: TRIAGE_AGENT_LABELS.skill,
      status: "done",
      source,
      latencyMs: Date.now() - started,
      headline: skill.label,
      detail: skill.description,
      confidence,
      fields: [
        field("Category", skill.category),
        field("Output", skill.output),
        field("Research", skill.research ? "Sources needed" : "No sources needed"),
      ],
    },
  };
}

export interface TriageRun {
  agents: TriageAgentWireResult[];
  summary: TriageSummaryWire;
  task: TaskAgentData;
  skill: SkillAgentData;
  usages: unknown[];
  latencyMs: number;
}

export interface TriageHooks {
  onStart?: (agent: { id: TriageAgentId; label: string }) => void;
  onResult?: (agent: TriageAgentWireResult) => void;
}

export async function runTriage(
  input: TriageAgentInput,
  hooks: TriageHooks = {},
): Promise<TriageRun> {
  const started = Date.now();

  hooks.onStart?.({ id: "task", label: TRIAGE_AGENT_LABELS.task });
  const taskRun = await runTaskAgent(input);
  hooks.onResult?.(taskRun.agent);

  hooks.onStart?.({ id: "skill", label: TRIAGE_AGENT_LABELS.skill });
  const skillRun = await runSkillAgent(input, taskRun.data);
  hooks.onResult?.(skillRun.agent);

  return {
    agents: [taskRun.agent, skillRun.agent],
    summary: {
      skillId: skillRun.data.skill.id,
      skillLabel: skillRun.data.skill.label,
      skillCategory: skillRun.data.skill.category,
      skillCount: V3_SKILLS.length,
      taskHeadline: taskRun.agent.headline,
      delivery: taskRun.data.delivery.id,
      needsResearch: taskRun.data.needsResearch,
      needsClarification: taskRun.data.needsClarification,
      route: taskRun.data.route,
      format: taskRun.data.format,
      researchDepth: taskRun.data.searchDepth,
    },
    task: taskRun.data,
    skill: skillRun.data,
    usages: [taskRun.usage, skillRun.usage],
    latencyMs: Date.now() - started,
  };
}
