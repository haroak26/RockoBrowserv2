import {
  deriveTasks,
  heuristicDepth,
  mentionsMcp,
  needsFreshFacts,
} from "../v11/engine/classify";
import type { V12Plan, V12Task, TaskKind } from "./contracts";
import { v12MaxTasks } from "./config";

const COMPARE =
  /\b(?:compare|comparison|versus|vs\.?|pros and cons|trade-?offs|better|worse|differ(?:ence|ent)?|contrast|rank(?:ing)?|difference between|older|previous generation|last generation)\b/i;
const MULTI_STEP =
  /\b(?:and then|then compare|and compare|after that|also|finally|and also|as well as|step \d|first[, ]|second[, ]|third[, ]|then\b)/i;
const SYNTHESIS_GOAL =
  /^(?:write|draft|produce|give|provide|create)\s+(?:me\s+)?(?:the\s+)?(?:complete\s+|final\s+|whole\s+)?(?:answer|response|summary|report|recommendation)\b/i;
const ACTION =
  /\b(?:sandbox|shell command|terminal|run (?:a )?command|execute (?:a )?command|install (?:a )?package|in the sandbox)\b/i;
const MATH = /\d\s*(?:\*\*|[+\-*/x×÷%])\s*\d|\b(?:times|plus|minus|divided by|percent of)\b/i;
const INFO_ASK =
  /\b(?:find|look up|search|research|investigate|evaluate|review|gather|get|information|stats?|statistics|specs?|specifications?|data|figures?|details?|latest|current|new|recent|release[sd]?|best|recommend)\b/i;
const RESEARCH_GOAL =
  /^(?:research|find|look up|gather|check|verify|investigate|search|collect|source|list)\b/i;
const DRAFT_GOAL =
  /\b(?:draft|write|outline|compose|summari[sz]e|plan|schedule|itinerary|checklist|packing|budget|estimate|roadmap|timeline|email|post|article|script|story|poem)\b/i;
const ADVICE_GOAL =
  /\b(?:recommend|choose|pick|decide|prioriti[sz]e|assess|advise|suggest)\b/i;

function taskId(index: number): string {
  return `t${index + 1}`;
}

function cleanGoal(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.]+$/, "")
    .slice(0, 220);
}

function kindForGoal(goal: string, fresh: boolean, agentic: boolean): TaskKind {
  if (mentionsMcp(goal) || ACTION.test(goal)) return "action";
  if (COMPARE.test(goal)) return fresh || agentic ? "compare" : "analysis";
  if (RESEARCH_GOAL.test(goal)) return "research";
  if (DRAFT_GOAL.test(goal)) return "draft";
  if (ADVICE_GOAL.test(goal)) return "analysis";
  if (fresh || agentic) return "research";
  return "draft";
}

function toolsForKind(kind: TaskKind, fresh: boolean): V12Task["tools"] {
  if (kind === "research") return "search";
  if (kind === "compare") return fresh ? "search" : "none";
  if (kind === "action") return "all";
  return "none";
}

function task(
  index: number,
  goal: string,
  kind: TaskKind,
  dependsOn: string[],
  final: boolean,
  tools?: V12Task["tools"],
): V12Task {
  return {
    id: taskId(index),
    kind,
    goal: cleanGoal(goal),
    dependsOn,
    tools: tools ?? toolsForKind(kind, false),
    final,
    status: "pending",
  };
}

function singleTask(
  latest: string,
  fresh: boolean,
  researchMode: boolean,
  mode: "direct" | "agentic",
): V12Task[] {
  if (mentionsMcp(latest) || ACTION.test(latest)) {
    return [task(0, latest, "action", [], true)];
  }
  if (MATH.test(latest)) {
    return [task(0, latest, "analysis", [], true, "compute")];
  }
  if (fresh || researchMode || mode === "agentic") {
    return [task(0, latest, "research", [], true)];
  }
  return [task(0, latest, "synthesize", [], true)];
}

function compareTasks(latest: string, fresh: boolean): V12Task[] {
  return [
    task(
      0,
      `Establish the facts for every side of this comparison: ${latest}. Gather the current/latest lineup and the baseline or older generation separately. Use official sources and batch independent searches. Do not compare yet.`,
      "research",
      [],
      false,
    ),
    task(
      1,
      `Fill the comparison gaps for: ${latest}. Identify every axis the user needs (capabilities, specs, price, performance, release timing, limitations). Check the ledger for each axis and search specifically for missing benchmark, review or comparison evidence before analysing. Return a compact evidence-backed comparison matrix only.`,
      fresh ? "compare" : "analysis",
      ["t1"],
      false,
      fresh ? "search" : "none",
    ),
    task(
      2,
      `Write the complete final answer for: ${latest}. Weigh every axis from the comparison, note disagreements in the evidence, cite sources and include a clear recommendation where useful.`,
      "synthesize",
      ["t1", "t2"],
      true,
    ),
  ];
}

export function planTasks(input: {
  latest: string;
  briefTasks: string[];
  mode: "direct" | "agentic";
  depth?: "concise" | "thorough";
  source?: "d1" | "fallback";
  researchMode?: boolean;
}): V12Plan {
  const latest = input.latest.trim();
  const fresh = needsFreshFacts(latest);
  const researchMode = input.researchMode === true;
  const compare = COMPARE.test(latest);
  const multi = MULTI_STEP.test(latest);
  const depth = input.depth ?? heuristicDepth(latest);
  const source = input.source ?? "fallback";
  const maxTasks = v12MaxTasks();
  const goals = (input.briefTasks.length > 0 ? input.briefTasks : deriveTasks(latest))
    .map(cleanGoal)
    .filter((goal) => Boolean(goal) && !SYNTHESIS_GOAL.test(goal))
    .slice(0, Math.max(1, maxTasks - 1));

  if (MATH.test(latest)) {
    return {
      tasks: singleTask(latest, fresh, researchMode, input.mode),
      depth,
      source,
      multiStep: false,
    };
  }

  if (!multi && !compare && goals.length <= 1) {
    return {
      tasks: singleTask(latest, fresh, researchMode, input.mode),
      depth,
      source,
      multiStep: false,
    };
  }

  const primarilyComparison = compare && !multi && goals.length <= 3;
  if (primarilyComparison && (fresh || researchMode || INFO_ASK.test(latest))) {
    return {
      tasks: compareTasks(latest, fresh).slice(0, maxTasks),
      depth: "thorough",
      source,
      multiStep: true,
    };
  }

  if (compare && !multi && goals.length <= 1) {
    return {
      tasks: [task(0, latest, "analysis", [], true)],
      depth: "thorough",
      source,
      multiStep: false,
    };
  }

  const workers: V12Task[] = [];
  for (const goal of goals) {
    const kind = kindForGoal(goal, fresh, input.mode === "agentic");
    workers.push(
      task(
        workers.length,
        goal,
        kind,
        [],
        false,
        toolsForKind(kind, fresh || input.mode === "agentic"),
      ),
    );
  }
  if (workers.length === 0) {
    workers.push(task(0, latest, fresh ? "research" : "draft", [], false));
  }
  const evidenceIds = workers
    .filter((worker) => worker.kind === "research" || worker.kind === "compare")
    .map((worker) => worker.id);
  const actionWorkers = workers.filter((worker) => worker.kind === "action");
  const actionIds = actionWorkers.map((worker) => worker.id);
  if (actionWorkers.length > 1 && MULTI_STEP.test(latest)) {
    const lowered = latest.toLowerCase();
    const position = (worker: V12Task): number => {
      const tokens = worker.goal
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((token) => token.length > 2);
      let best = Number.POSITIVE_INFINITY;
      for (const token of tokens.slice(0, 6)) {
        const index = lowered.indexOf(token);
        if (index >= 0 && index < best) best = index;
      }
      return best;
    };
    const orderedActions = [...actionWorkers].sort(
      (left, right) => position(left) - position(right),
    );
    for (let index = 1; index < orderedActions.length; index += 1) {
      const previous = orderedActions[index - 1];
      const current = orderedActions[index];
      if (previous && current) current.dependsOn = [previous.id];
    }
  }
  if (evidenceIds.length > 0 || actionIds.length > 0) {
    for (const worker of workers) {
      if (worker.kind !== "analysis" && worker.kind !== "draft") continue;
      const deps = [...evidenceIds, ...actionIds].filter((id) => id !== worker.id);
      if (deps.length > 0) worker.dependsOn = deps;
    }
  }
  const dependencyIds = workers.map((worker) => worker.id);
  const synthesis = task(
    workers.length,
    `Write the complete final answer for: ${latest}. Use every finding above and cover all parts.`,
    "synthesize",
    dependencyIds,
    true,
  );
  workers.push(synthesis);
  return {
    tasks: workers.slice(0, maxTasks),
    depth: researchMode ? "thorough" : depth,
    source,
    multiStep: workers.length > 1,
  };
}
