import { runDecision } from "../../liquid";
import type { AgentRoute, TriageAgentWireResult } from "../shared/events";
import type { V3Skill } from "./skills";
import {
  TRIAGE_AGENT_LABELS,
  readProbability,
  type TaskAgentData,
} from "./triage";
import type { ResearchEvidence } from "./research";

const VERIFY_TIMEOUT_MS = (() => {
  const parsed = Number.parseInt(
    (process.env.ROCKO_VERIFY_TIMEOUT_MS ?? "").trim(),
    10,
  );
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 60_000
    ? parsed
    : 12_000;
})();

const REVIEW_THRESHOLD = 0.55;

export interface VerificationInput {
  message: string;
  task: TaskAgentData;
  skill: V3Skill;
  route: AgentRoute;
  draft: string;
  evidence: ResearchEvidence;
  signal: AbortSignal;
}

export interface VerificationRun {
  agent: TriageAgentWireResult;
  needsRevision: boolean;
  needsMoreResearch: boolean;
  issues: string[];
  usages: unknown[];
  latencyMs: number;
}

function flag(value: number | null): boolean {
  return value !== null && value >= REVIEW_THRESHOLD;
}

function verificationAgent(
  started: number,
  source: "d1" | "heuristic",
  headline: string,
  detail: string,
  confidence: number,
  fields: { label: string; value: string }[],
): TriageAgentWireResult {
  return {
    id: "verifier",
    label: TRIAGE_AGENT_LABELS.verifier,
    status: "done",
    source,
    latencyMs: Date.now() - started,
    headline,
    detail,
    confidence,
    fields,
  };
}

export async function runVerifier(
  input: VerificationInput,
): Promise<VerificationRun> {
  const started = Date.now();
  const usages: unknown[] = [];

  if (!input.draft.trim()) {
    return {
      agent: verificationAgent(
        started,
        "heuristic",
        "Nothing to verify",
        "The writer produced no content.",
        0.2,
        [
          { label: "Complete", value: "No" },
          { label: "Grounded", value: "No" },
          { label: "Format", value: "No" },
        ],
      ),
      needsRevision: false,
      needsMoreResearch: false,
      issues: [],
      usages,
      latencyMs: Date.now() - started,
    };
  }

  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 4_000),
      today: new Date().toISOString().slice(0, 10),
      task: {
        work: input.task.work.label,
        output: input.task.delivery.label,
        effort: input.task.complexity.label,
        structure: input.task.structure.label,
        verifyPremise: input.task.verifyPremise,
      },
      skill: {
        label: input.skill.label,
        instructions: input.skill.instructions,
        output: input.skill.output,
      },
      route: input.route,
      evidence: input.evidence.sources.slice(0, 6).map((source) => ({
        title: source.title,
        url: source.url,
        excerpt: source.excerpt.slice(0, 300),
      })),
      draft: input.draft.trim().slice(0, 14_000),
    },
    questions: {
      delivers_task: {
        type: "noul",
        instructions:
          "Does the draft fully deliver the finished result the user asked for, rather than a plan, an outline, a partial answer or a promise?",
      },
      is_complete: {
        type: "noul",
        instructions:
          "Is the draft complete and finished? Return false when it stops early, cuts off, leaves placeholders, or covers only part of the request.",
      },
      is_grounded: {
        type: "noul",
        instructions:
          "Are the factual claims in the draft supported by the supplied evidence or durable general knowledge? Return false for invented sources, numbers, quotes or unsupported current facts.",
      },
      matches_format: {
        type: "noul",
        instructions:
          "Does the draft follow the requested deliverable format and structure, for example a ready-to-send email, complete code, a table, or a slide-by-slide deck?",
      },
      needs_revision: {
        type: "noul",
        instructions:
          "Would a revision materially improve the draft before it is shown to the user? Return true for a clear quality problem, not for a minor stylistic preference.",
      },
      needs_more_research: {
        type: "noul",
        instructions:
          "Does the draft fail because important external evidence is missing, and would one more targeted search fix it? Return false when the problem can be fixed by rewriting.",
      },
      severity: {
        type: "choice",
        instructions:
          "How serious are the problems in the draft?",
        criteria: {
          none: "The draft is ready to deliver.",
          minor: "A small polish would help but the draft is usable.",
          major: "The draft has a clear problem that should be fixed before delivery.",
        },
      },
    },
    signal: input.signal,
    timeoutMs: VERIFY_TIMEOUT_MS,
  }).catch(() => null);

  if (!result) {
    return {
      agent: verificationAgent(
        started,
        "heuristic",
        "Quality check unavailable",
        "The verifier could not run; delivering the writer's draft.",
        0.45,
        [
          { label: "Complete", value: "Unknown" },
          { label: "Grounded", value: "Unknown" },
          { label: "Format", value: "Unknown" },
        ],
      ),
      needsRevision: false,
      needsMoreResearch: false,
      issues: [],
      usages,
      latencyMs: Date.now() - started,
    };
  }

  usages.push(result.usage);
  const delivers = readProbability(result.answers.delivers_task);
  const complete = readProbability(result.answers.is_complete);
  const grounded = readProbability(result.answers.is_grounded);
  const format = readProbability(result.answers.matches_format);
  const revision = readProbability(result.answers.needs_revision);
  const moreResearch = readProbability(result.answers.needs_more_research);
  const severityRaw = result.answers.severity;
  const severity =
    severityRaw && typeof severityRaw === "object"
      ? String((severityRaw as Record<string, unknown>).choice ?? "")
      : "";

  const issues: string[] = [];
  if (delivers !== null && delivers < REVIEW_THRESHOLD) {
    issues.push("The draft does not fully deliver the result the user asked for.");
  }
  if (complete !== null && complete < REVIEW_THRESHOLD) {
    issues.push("The draft is incomplete or stops before the work is finished.");
  }
  if (grounded !== null && grounded < REVIEW_THRESHOLD) {
    issues.push(
      "Some claims are unsupported or rely on facts that are not in the evidence. Use only supplied evidence or mark uncertainty.",
    );
  }
  if (format !== null && format < REVIEW_THRESHOLD) {
    issues.push(
      "The draft does not follow the requested deliverable format or structure.",
    );
  }
  const needsRevision =
    issues.length > 0 ||
    flag(revision) ||
    (severity === "major" && !flag(delivers));
  const needsMoreResearch =
    flag(moreResearch) && input.route === "web";
  if (needsRevision && issues.length === 0) {
    issues.push("A revision would materially improve the quality of the draft.");
  }

  const headline = needsRevision
    ? needsMoreResearch
      ? "More evidence and a revision needed"
      : "Revision needed"
    : "Quality check passed";
  const detail = needsRevision
    ? issues.join(" ")
    : "The draft delivers the task, is complete, and matches the requested format.";

  return {
    agent: verificationAgent(
      started,
      "d1",
      headline,
      detail,
      needsRevision ? 0.74 : 0.86,
      [
        { label: "Complete", value: flag(complete) ? "Yes" : "No" },
        { label: "Grounded", value: flag(grounded) ? "Yes" : "No" },
        { label: "Format", value: flag(format) ? "Yes" : "No" },
        { label: "Revision", value: needsRevision ? "Yes" : "No" },
      ],
    ),
    needsRevision,
    needsMoreResearch,
    issues,
    usages,
    latencyMs: Date.now() - started,
  };
}
