import type { ChatAttachment, PipelineContext } from "../shared/types";
import { runDecision } from "../../liquid";
import { configuredMcpServers } from "../../mcp/client";
import {
  readChoice,
  readChoices,
  readConfidence,
  readDate,
  readNoul,
  readScore,
  readText,
} from "../shared/decision";
import { routeLocally } from "../v4/router";
import {
  findV4Skill,
  skillCandidates,
  type V4Skill,
} from "../v4/skills";
import { addUsage } from "../v6/utils";
import { compileContract } from "./contract";
import { v7PlanTimeoutMs, v7Thinking } from "./budget";
import {
  DECISION_TASK_CRITERIA,
  SENSITIVITY_CRITERIA,
  TASK_PROFILES,
  resolveProfile,
} from "./profiles";
import {
  detectSignals,
  queriesFor,
  signalSummary,
  type V7Signals,
} from "./signals";
import { pickFactFileVariant, selectSkillStack } from "./resources";
import {
  SENSITIVITY_ALIASES,
  TASK_ALIASES,
  type V7Constraints,
  type V7EntityKind,
  type V7Plan,
  type V7PlanResult,
  type V7Sensitivity,
  type V7TaskId,
} from "./types";
import type { V7PlanBase } from "./contract";

const TASK_IDS = Object.keys(TASK_PROFILES) as V7TaskId[];
const SENSITIVITY_IDS: (V7Sensitivity | "none")[] = [
  "political",
  "high_stakes",
  "contested",
  "breaking",
  "personal_data",
  "none",
];
const SLOTS = ["recipient", "budget", "deadline", "length", "format", "audience", "none"];
const ENTITY_KINDS: V7EntityKind[] = [
  "person",
  "place",
  "organization",
  "event",
  "product",
  "concept",
  "other",
  "none",
];

function taskFromAnswer(answer: unknown): V7TaskId | null {
  const raw = readChoice(answer);
  if (!raw) return null;
  const normalized = raw.toLowerCase().replace(/[\s-]+/g, "_");
  if ((TASK_IDS as string[]).includes(normalized)) return normalized as V7TaskId;
  return TASK_ALIASES[normalized] ?? TASK_ALIASES[normalized.replace(/_/g, "")] ?? null;
}

function sensitivityFromToken(token: string): V7Sensitivity | null {
  const normalized = token.toLowerCase().replace(/[\s-]+/g, "_");
  if ((SENSITIVITY_IDS as string[]).includes(normalized)) {
    return normalized as V7Sensitivity;
  }
  return SENSITIVITY_ALIASES[normalized] ?? null;
}

function sensitivitiesFromAnswer(answer: unknown): V7Sensitivity[] {
  const values = readChoices(answer).choices;
  const result: V7Sensitivity[] = [];
  for (const value of values) {
    const sensitivity = sensitivityFromToken(value);
    if (!sensitivity || sensitivity === "none") continue;
    if (!result.includes(sensitivity)) result.push(sensitivity);
  }
  return result;
}

function skillFromToken(token: string, candidates: V4Skill[]): V4Skill | null {
  const normalized = token.trim().toLowerCase();
  const numbered = /^skill[_-]?(\d+)$/i.exec(normalized);
  if (numbered) {
    const index = Number.parseInt(numbered[1], 10) - 1;
    return candidates[index] ?? null;
  }
  return (
    candidates.find(
      (skill) =>
        skill.id === normalized ||
        skill.id === normalized.replace(/\s+/g, "-") ||
        skill.label.toLowerCase() === normalized,
    ) ??
    findV4Skill(normalized) ??
    findV4Skill(normalized.replace(/\s+/g, "-")) ??
    null
  );
}

function skillsFromAnswer(answer: unknown, candidates: V4Skill[]): V4Skill[] {
  const values = readChoices(answer).choices;
  const skills: V4Skill[] = [];
  for (const value of values) {
    const skill = skillFromToken(value, candidates);
    if (!skill) continue;
    if (skills.some((entry) => entry.id === skill.id)) continue;
    skills.push(skill);
  }
  return skills;
}

function effortFromAnswer(answer: unknown): number {
  const score = readScore(answer).score;
  if (score === null) return 1;
  return Math.max(0, Math.min(2, score));
}

function fallbackConstraints(message: string): V7Constraints {
  const budget =
    /\$\s?[\d,]+(?:\.\d+)?(?:\s?(?:k|m|million|billion))?/i.exec(message)?.[0] ??
    /\b\d[\d,]*(?:\.\d+)?\s?(?:dollars|usd|eur|gbp|pounds)\b/i.exec(message)?.[0] ??
    null;
  const deadline =
    /\b(?:by|before|due(?: on)?)\s+([^,.;\n]{2,40})/i.exec(message)?.[1]?.trim() ??
    /\b\d{4}-\d{2}-\d{2}\b/.exec(message)?.[0] ??
    null;
  const length =
    /\b\d[\d,]*\s*(?:words?|characters?|chars?|pages?|slides?|bullets?)\b/i.exec(
      message,
    )?.[0] ?? null;
  return { budget, deadline, recipient: null, length };
}

function constraintsFromAnswers(
  answers: Record<string, unknown> | undefined,
  message: string,
): V7Constraints {
  const fallback = fallbackConstraints(message);
  const budget = readText(answers?.budget);
  const deadline = readDate(answers?.deadline);
  const recipient = readText(answers?.recipient);
  const length = readText(answers?.length);
  const accepted = (found: number | null, text: string | null): string | null =>
    text && (found === null || found >= 0.5) ? text : null;
  return {
    budget: accepted(budget.found, budget.text) ?? fallback.budget,
    deadline:
      accepted(deadline.found, deadline.date) ??
      accepted(deadline.found, deadline.text) ??
      fallback.deadline,
    recipient: accepted(recipient.found, recipient.text) ?? fallback.recipient,
    length: accepted(length.found, length.text) ?? fallback.length,
  };
}

function complexityFromEffort(effort: number): "low" | "medium" | "high" {
  if (effort >= 1.7) return "high";
  if (effort >= 0.8) return "medium";
  return "low";
}

function inferEntityKind(message: string): V7EntityKind {
  if (
    /\b(city|country|town|village|region|state|province|island|river|mountain|lake|place|capital)\b/i.test(
      message,
    )
  ) {
    return "place";
  }
  if (
    /\b(company|corporation|startup|firm|organisation|organization|agency|team|club|university|school|nonprofit)\b/i.test(
      message,
    )
  ) {
    return "organization";
  }
  if (
    /\b(event|war|battle|election|summit|conference|festival|scandal|launch|release|incident|attack)\b/i.test(
      message,
    )
  ) {
    return "event";
  }
  if (/\b(product|phone|laptop|camera|car|app|software|console|device)\b/i.test(message)) {
    return "product";
  }
  if (/\b(concept|theory|idea|principle|algorithm|framework)\b/i.test(message)) {
    return "concept";
  }
  if (
    /\b(who is|born|net worth|richest|biography|age|height|married|wife|husband|son|daughter|CEO|founder|president|prime minister)\b/i.test(
      message,
    )
  ) {
    return "person";
  }
  return "other";
}

function fallbackTask(signals: V7Signals, localLane: string): V7TaskId {
  if (signals.actionRequest) return "action";
  if (signals.factFileRequest) return "fact_file";
  if (signals.comparisonRequest) return "compare";
  if (signals.codeRequest) return "code";
  if (signals.visualRequest) return "visual";
  if (signals.planningRequest) return "plan";
  if (signals.messageRequest) return "message";
  if (signals.transformRequest) return "transform";
  if (signals.timeSensitive || localLane === "research" || localLane === "images") {
    return "research";
  }
  return "normal";
}

function fallbackSensitivities(signals: V7Signals): V7Sensitivity[] {
  const values: V7Sensitivity[] = [];
  if (signals.politicalRequest) values.push("political");
  if (signals.highStakesRequest) values.push("high_stakes");
  return values;
}

function applySkillImpliedTask(
  task: V7TaskId,
  skills: V4Skill[],
  sensitivities: V7Sensitivity[],
): { task: V7TaskId; sensitivities: V7Sensitivity[] } {
  let nextTask = task;
  const nextSensitivities = [...sensitivities];
  const ids = new Set(skills.map((skill) => skill.id));
  if (ids.has("fact-file") && nextTask !== "fact_file") nextTask = "fact_file";
  if (ids.has("political-balance-brief") && !nextSensitivities.includes("political")) {
    nextSensitivities.push("political");
  }
  if (ids.has("high-stakes-explainer") && !nextSensitivities.includes("high_stakes")) {
    nextSensitivities.push("high_stakes");
  }
  if (
    nextTask === "normal" &&
    skills.some((skill) => skill.output === "code") &&
    ids.has("code-writer")
  ) {
    nextTask = "code";
  }
  return { task: nextTask, sensitivities: nextSensitivities };
}

function skillCriteria(candidates: V4Skill[]): Record<string, string> {
  const criteria: Record<string, string> = {};
  candidates.forEach((skill, index) => {
    criteria[`skill_${index + 1}`] = `${skill.label}: ${skill.description}`;
  });
  criteria.none = "No extra skill.";
  return criteria;
}

function buildPlan(input: {
  message: string;
  signals: V7Signals;
  candidates: V4Skill[];
  task: V7TaskId;
  sensitivities: V7Sensitivity[];
  chosenSkills: V4Skill[];
  effort: number;
  constraints: V7Constraints;
  needsClarification: boolean;
  missingSlot: string;
  entityKind: V7EntityKind;
  explicitUrl: string | null;
  source: "d1" | "fallback";
  confidence: number;
}): V7Plan {
  const { task, sensitivities } = applySkillImpliedTask(
    input.task,
    input.chosenSkills,
    input.sensitivities,
  );
  const resolved = resolveProfile(task, sensitivities);
  const primary =
    input.chosenSkills.find((skill) => skill.id !== "general-answer") ??
    input.chosenSkills[0] ??
    findV4Skill(resolved.profile.preferredSkills[0] ?? "general-answer") ??
    findV4Skill("general-answer")!;
  const chosen = input.chosenSkills.length > 0 ? input.chosenSkills : [primary];
  const skills = selectSkillStack(primary, chosen.filter((skill) => skill.id !== primary.id));
  const supportingSkills = skills.slice(1);
  const layout = resolved.profile.layout;
  const entityKind =
    task === "fact_file"
      ? input.entityKind === "none"
        ? inferEntityKind(input.message)
        : input.entityKind
      : input.entityKind;
  const layoutVariant =
    layout === "fact_file" ? pickFactFileVariant(entityKind, input.message) : undefined;
  const format =
    layout === "visual" ? "visual" : layout === "code" ? "code" : "markdown";
  const effort = input.effort;
  const queries =
    resolved.profile.evidence.actions.includes("search") ||
    resolved.profile.evidence.actions.includes("fetch")
      ? queriesFor(input.message, primary, input.signals)
      : [];
  const base: V7PlanBase = {
    message: input.message,
    task,
    sensitivities,
    profile: resolved.profile,
    constraints: input.constraints,
    skill: primary,
    skills,
    supportingSkills,
    lane: "direct",
    move: "answer",
    format,
    deliverable: resolved.profile.deliverable,
    layout,
    ...(layoutVariant ? { layoutVariant } : {}),
    queries,
    explicitUrl: input.explicitUrl,
    complexity: complexityFromEffort(effort),
    effort,
    thinking: v7Thinking(resolved.profile, effort, input.message),
    needsClarification:
      input.needsClarification && input.missingSlot !== "none",
    missingSlots:
      input.needsClarification && input.missingSlot !== "none"
        ? [input.missingSlot]
        : [],
    entityKind,
    source: input.source,
    confidence: input.confidence,
    candidates: input.candidates,
  };
  const contract = compileContract(base);
  const plan: V7Plan = {
    ...base,
    lane: contract.lane,
    move: contract.move,
    format: contract.format,
    contract,
  };
  return plan;
}

export async function planV7(input: {
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  attachments?: ChatAttachment[];
  ctx: PipelineContext;
}): Promise<V7PlanResult> {
  const signals = detectSignals(input.message, input.history);
  const candidates = skillCandidates(input.message, 12);
  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      conversation: input.history.slice(-4).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 500),
      })),
      signals: signalSummary(signals),
      attachments: (input.attachments ?? []).map((attachment) => ({
        name: attachment.name,
        type: attachment.type,
        kind: attachment.kind,
        size: attachment.size,
        text_preview: attachment.text?.slice(0, 800) ?? null,
      })),
      candidate_skills: candidates.map((skill, index) => ({
        token: `skill_${index + 1}`,
        id: skill.id,
        label: skill.label,
        description: skill.description,
      })),
      connectors_available: configuredMcpServers().length > 0,
    },
    questions: {
      task: {
        type: "choice",
        instructions:
          "Choose the single best task profile for the user's request. Pick exactly one. When attachments are present and the user asks about their contents, choose attachment_analysis. Choose political or high_stakes when those are the primary need; the planner will add the matching sensitivity.",
        criteria: DECISION_TASK_CRITERIA,
      },
      skills: {
        type: "choice",
        multiple: true,
        instructions:
          "Choose every skill that materially improves the result, at most three. Choose none when no extra skill is needed.",
        criteria: skillCriteria(candidates),
      },
      sensitivities: {
        type: "choice",
        multiple: true,
        instructions:
          "Choose every sensitivity that applies to this request. Choose none when no special handling is needed.",
        criteria: SENSITIVITY_CRITERIA,
      },
      effort: {
        type: "score",
        instructions:
          "How much work does this request need? Consider length, evidence, reasoning and format.",
        criteria: [
          "Low: a short, simple answer with no research or complex format.",
          "Medium: a normal answer with some structure, evidence or detail.",
          "High: a long deliverable, research, code, visual or multi-step reasoning.",
        ],
      },
      needs_clarification: {
        type: "noul",
        instructions:
          "Would one short clarifying question materially improve the result? Return true only when the missing detail cannot be reasonably assumed.",
      },
      missing_slot: {
        type: "choice",
        instructions:
          "If clarification is needed, which detail is missing? Otherwise choose none.",
        criteria: {
          recipient: "The person, audience or recipient is missing.",
          budget: "A budget, price or spending limit is missing.",
          deadline: "A date, deadline or time window is missing.",
          length: "A required length or size is missing.",
          format: "A required format or deliverable shape is missing.",
          audience: "The target audience or reading level is missing.",
          none: "No clarification is needed.",
        },
      },
      entity_kind: {
        type: "choice",
        instructions:
          "If the request is about a specific entity, what kind is it? Otherwise choose none.",
        criteria: {
          person: "A person or group of people.",
          place: "A city, country, region, building or other place.",
          organization: "A company, team, school, agency or other organisation.",
          event: "A specific event, incident, election, war or launch.",
          product: "A product, device, app or service.",
          concept: "A theory, idea, algorithm or framework.",
          other: "Another specific entity.",
          none: "No specific entity is the subject.",
        },
      },
      budget: {
        type: "text",
        instructions:
          "What budget or spending limit does the request specify? Return the value as written, or not found when none is given.",
      },
      deadline: {
        type: "date",
        instructions:
          "What deadline or due date does the request specify? Return the date, or not found when none is given.",
      },
      recipient: {
        type: "text",
        instructions:
          "Who is the recipient, audience or subject the work is for? Return the name as written, or not found when none is given.",
      },
      length: {
        type: "text",
        instructions:
          "What length or size limit does the request specify? Return it as written, or not found when none is given.",
      },
    },
    signal: input.ctx.signal,
    timeoutMs: v7PlanTimeoutMs(),
  }).catch(() => null);

  if (result) {
    input.ctx.metrics.decisionCalls += 1;
    addUsage(input.ctx, result.usage);
  } else {
    input.ctx.metrics.fallbackReasons.push("plan-decision-fallback");
  }

  const decisionTask = taskFromAnswer(result?.answers.task);
  const rawTask =
    readChoice(result?.answers.task)?.toLowerCase().replace(/[\s-]+/g, "_") ?? null;
  const impliedSensitivities: V7Sensitivity[] =
    rawTask === "political"
      ? ["political"]
      : rawTask === "high_stakes"
        ? ["high_stakes"]
        : [];
  const decisionSensitivities = [
    ...new Set([
      ...impliedSensitivities,
      ...sensitivitiesFromAnswer(result?.answers.sensitivities),
    ]),
  ];
  const decisionSkills = skillsFromAnswer(result?.answers.skills, candidates);
  const decisionEffort = effortFromAnswer(result?.answers.effort);
  const clarificationProbability = readNoul(result?.answers.needs_clarification);
  const missingSlot = readChoice(result?.answers.missing_slot, SLOTS) ?? "none";
  const entityKind =
    (readChoice(result?.answers.entity_kind, ENTITY_KINDS) as V7EntityKind | null) ??
    "none";
  const constraints = constraintsFromAnswers(result?.answers, input.message);
  const decisionConfidence =
    readConfidence(result?.answers.task) ??
    readConfidence(result?.answers.skills) ??
    readConfidence(result?.answers.sensitivities) ??
    0.8;

  const usedDecision =
    Boolean(decisionTask) ||
    decisionSkills.length > 0 ||
    decisionSensitivities.length > 0;

  if (!usedDecision) {
    input.ctx.metrics.fallbackReasons.push("plan-decision-incomplete");
  }
  const local = usedDecision
    ? null
    : routeLocally({
        message: input.message,
        history: input.history,
      });

  const attachmentFallback =
    (input.attachments?.length ?? 0) > 0 &&
    /\b(?:image|photo|picture|screenshot|attachment|attached|document|file|analy[sz]e|describe|read|extract|what is in|what's in)\b/i.test(
      input.message,
    )
      ? "attachment_analysis"
      : null;
  const task =
    decisionTask ?? attachmentFallback ?? fallbackTask(signals, local?.lane ?? "direct");
  const sensitivities =
    decisionSensitivities.length > 0
      ? decisionSensitivities
      : fallbackSensitivities(signals);
  const chosenSkills =
    decisionSkills.length > 0
      ? decisionSkills
      : [local?.skill ?? candidates[0] ?? findV4Skill("general-answer")!];
  const effort = decisionEffort;
  const needsClarification =
    clarificationProbability !== null && clarificationProbability >= 0.7;
  const source: V7Plan["source"] = usedDecision ? "d1" : "fallback";
  const plan = buildPlan({
    message: input.message,
    signals,
    candidates,
    task,
    sensitivities,
    chosenSkills,
    effort,
    constraints,
    needsClarification,
    missingSlot,
    entityKind,
    explicitUrl: signals.explicitUrl,
    source,
    confidence: source === "d1" ? Math.max(0.5, Math.min(0.98, decisionConfidence)) : local?.confidence ?? 0.5,
  });

  input.ctx.log(
    `v7-plan task=${plan.task} sensitivities=${plan.sensitivities.join(",") || "none"} skills=${plan.skills
      .map((skill) => skill.id)
      .join(",")} layout=${plan.layout} stream=${plan.contract.streamPolicy} source=${plan.source} confidence=${plan.confidence.toFixed(2)} decision=${
      result ? `${result.model}/${result.latencyMs}ms` : "fallback"
    }`,
  );

  return { plan, candidates };
}
