import type { V7Plan, V7TurnContract } from "./types";
import {
  layoutMaxTokens,
  v7MaxTurns,
  v7MaxTokens,
  v7Thinking,
} from "./budget";
import {
  pickFactFileVariant,
  skillAcceptanceChecks,
  skillSections,
} from "./resources";

export type V7PlanBase = Omit<V7Plan, "contract">;

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function evidenceActions(plan: V7PlanBase): V7TurnContract["evidence"]["actions"] {
  const actions = new Set(plan.profile.evidence.actions);
  if (plan.explicitUrl) actions.add("fetch");
  if (plan.profile.evidence.imageSearch || plan.task === "fact_file") actions.add("images");
  return [...actions];
}

function laneFor(plan: V7PlanBase): V7TurnContract["lane"] {
  const actions = evidenceActions(plan);
  if (plan.profile.toolMode === "action" || plan.task === "action") return "action";
  if (
    plan.task === "research" ||
    plan.task === "current_events" ||
    plan.task === "fact_check" ||
    plan.task === "fact_file" ||
    actions.includes("search") ||
    actions.includes("fetch")
  ) {
    return "research";
  }
  if (actions.includes("images")) return "images";
  return "direct";
}

function moveFor(plan: V7PlanBase, lane: V7TurnContract["lane"]): V7TurnContract["move"] {
  if (lane === "action") return "tool";
  if (plan.explicitUrl && evidenceActions(plan).includes("fetch")) return "fetch";
  if (lane === "images") return "images";
  if (lane === "research") return "search";
  return "answer";
}

function toolPolicyFor(plan: V7PlanBase): V7TurnContract["toolPolicy"] {
  if (plan.profile.toolMode === "action" || plan.task === "action") {
    return { mode: "action", allowlist: [] };
  }
  if (
    plan.profile.toolMode === "research" ||
    plan.task === "research" ||
    plan.task === "current_events" ||
    plan.task === "fact_check" ||
    plan.task === "fact_file"
  ) {
    return {
      mode: "research",
      allowlist: ["web_search", "image_search", "fetch_url", "search_skills"],
    };
  }
  return { mode: "none", allowlist: [] };
}

export function compileContract(plan: V7PlanBase): V7TurnContract {
  const lane = laneFor(plan);
  const evidence = {
    actions: evidenceActions(plan),
    minSources: plan.profile.evidence.minSources,
    preferFresh: plan.profile.evidence.preferFresh,
    imageSearch: plan.profile.evidence.imageSearch || plan.task === "fact_file",
  };
  const layoutVariant =
    plan.layout === "fact_file"
      ? plan.layoutVariant ?? pickFactFileVariant(plan.entityKind, plan.message)
      : plan.layoutVariant;
  const requiredSections = unique([
    ...plan.profile.requiredSections,
    ...skillSections(plan.skills),
  ]);
  const writing: V7TurnContract["writer"] = {
    maxTokens: Math.min(v7MaxTokens(plan.profile), layoutMaxTokens(plan.layout)),
    temperature: plan.profile.temperature,
    thinking: v7Thinking(plan.profile, plan.effort, plan.message),
  };
  const verification: V7TurnContract["verification"] = {
    checks: unique(plan.profile.verificationChecks),
    label: plan.profile.verificationLabel,
    minConfidence: 0.6,
    requiredSections,
    political: plan.sensitivities.includes("political"),
    highStakes: plan.sensitivities.includes("high_stakes"),
    factFile: plan.task === "fact_file",
    factCheck: plan.task === "fact_check",
    code: plan.task === "code",
    visual: plan.task === "visual",
  };
  const constraintChecks = [
    plan.constraints.budget
      ? `Respect the requested budget: ${plan.constraints.budget}.`
      : "",
    plan.constraints.deadline
      ? `Respect the requested deadline: ${plan.constraints.deadline}.`
      : "",
    plan.constraints.recipient
      ? `Address the requested recipient: ${plan.constraints.recipient}.`
      : "",
    plan.constraints.length
      ? `Respect the requested length: ${plan.constraints.length}.`
      : "",
  ];
  return {
    task: plan.task,
    sensitivities: plan.sensitivities,
    layout: plan.layout,
    ...(layoutVariant ? { layoutVariant } : {}),
    deliverable: plan.deliverable,
    format: plan.format,
    lane,
    move: moveFor(plan, lane),
    constraints: plan.constraints,
    evidence,
    toolPolicy: toolPolicyFor(plan),
    writer: writing,
    verification,
    streamPolicy: plan.profile.streamPolicy,
    acceptanceChecks: unique([
      ...plan.profile.acceptanceChecks,
      ...skillAcceptanceChecks(plan.skills),
      ...constraintChecks,
    ]),
    skillIds: plan.skills.map((skill) => skill.id),
    clarify: plan.needsClarification,
    missingSlots: plan.missingSlots,
    entityKind: plan.entityKind,
    maxTurns: v7MaxTurns(),
  };
}
