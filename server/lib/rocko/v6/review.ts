import { runDecision } from "../../liquid";
import { isWebSearchConfigured } from "../../web-search";
import type { PipelineContext } from "../shared/types";
import { v6ReviewTimeoutMs } from "./budget";
import {
  REVIEW_LABELS,
  type V6Evidence,
  type V6Plan,
  type V6Review,
  type V6ReviewIssue,
  type V6ReviewVerdict,
} from "./types";
import { addUsage, readBoolean, readChoice } from "./utils";

const VERDICTS: V6ReviewVerdict[] = [
  "finish",
  "revise",
  "research",
  "answer",
  "clarify",
];

const NEXT_ALIASES: Record<string, V6ReviewVerdict> = {
  done: "finish",
  complete: "finish",
  ready: "finish",
  present: "finish",
  improve: "revise",
  rewrite: "revise",
  retry: "revise",
  continue: "revise",
  more_research: "research",
  "more-research": "research",
  search: "research",
  rewrite_answer: "answer",
  "rewrite-answer": "answer",
  ask_user: "clarify",
  "ask-user": "clarify",
};

const ISSUES: V6ReviewIssue[] = [
  "none",
  "missing_detail",
  "too_generic",
  "unsupported",
  "wrong_format",
  "incomplete",
  "off_topic",
];

const ISSUE_TEXT: Record<V6ReviewIssue, string> = {
  none: "No specific issue.",
  missing_detail: "An important detail or part of the request is missing.",
  too_generic: "The draft is generic and does not use the user's specifics.",
  unsupported: "A factual claim is not supported by the supplied evidence.",
  wrong_format: "The format or deliverable shape is wrong.",
  incomplete: "The draft stops before the work is finished.",
  off_topic: "The draft answers a different request.",
};

function clipDraft(draft: string): string {
  if (draft.length <= 3_000) return draft;
  return `${draft.slice(0, 2_200)}\n\n[...]\n\n${draft.slice(-800)}`;
}

function evidencePreview(evidence: V6Evidence): unknown[] {
  return evidence.sources.slice(0, 5).map((source) => ({
    title: source.title,
    url: source.url,
    published: source.publishDate,
    excerpt: source.excerpt.slice(0, 360),
  }));
}

function fallbackVerdict(draft: string): V6ReviewVerdict {
  return draft.trim().length > 0 ? "finish" : "answer";
}

export async function reviewTurn(input: {
  plan: V6Plan;
  evidence: V6Evidence;
  message: string;
  draft: string;
  turnIndex: number;
  previousVerdict?: V6ReviewVerdict;
  ctx: PipelineContext;
}): Promise<V6Review> {
  const startedAt = Date.now();
  const draft = input.draft.trim();
  if (!draft) {
    return {
      verdict: "answer",
      issue: "none",
      reason: "No usable draft yet, writing the answer.",
      latencyMs: Date.now() - startedAt,
      source: "fallback",
    };
  }

  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 2_500),
      today: new Date().toISOString().slice(0, 10),
      task: input.plan.task,
      deliverable: input.plan.deliverable,
      format: input.plan.format,
      skills: [input.plan.skill.label, ...input.plan.supportingSkills.map((skill) => skill.label)],
      turn: input.turnIndex,
      previous_review: input.previousVerdict ?? "none",
      draft: clipDraft(draft),
      sources: evidencePreview(input.evidence),
    },
    questions: {
      ready: {
        type: "noul",
        instructions:
          "Is this draft complete, accurate, correctly formatted and ready to show the user? Return true only when it fully answers the current request.",
      },
      next: {
        type: "choice",
        instructions:
          "Choose the single best next move. Pick exactly one. Prefer finish when the draft is good enough.",
        criteria: {
          finish: "The draft is ready. Present it now.",
          revise: "The draft has a fixable quality issue. Improve it with the same evidence.",
          research: "One more targeted search could materially improve accuracy or completeness.",
          answer: "There is no usable draft. Write the answer now.",
          clarify: "The request cannot be answered without asking the user one short question.",
        },
      },
      issue: {
        type: "choice",
        instructions:
          "If another move is needed, choose the main issue. Otherwise choose none.",
        criteria: ISSUE_TEXT,
      },
    },
    signal: input.ctx.signal,
    timeoutMs: v6ReviewTimeoutMs(),
  }).catch(() => null);

  if (!result) {
    input.ctx.metrics.fallbackReasons.push("review-decision-fallback");
    const verdict = fallbackVerdict(draft);
    return {
      verdict,
      issue: "none",
      reason:
        verdict === "finish"
          ? "Review skipped, the draft is ready."
          : "Review skipped, writing the answer.",
      latencyMs: Date.now() - startedAt,
      source: "fallback",
    };
  }

  input.ctx.metrics.decisionCalls += 1;
  addUsage(input.ctx, result.usage);

  const ready = readBoolean(result.answers.ready, false);
  const directNext = readChoice(result.answers.next, VERDICTS) as V6ReviewVerdict | null;
  const rawNext = directNext ?? readChoice(result.answers.next);
  const next =
    directNext ??
    (rawNext
      ? (NEXT_ALIASES[rawNext.toLowerCase().replace(/\s+/g, "-")] ?? null)
      : null);
  const issue =
    (readChoice(result.answers.issue, ISSUES) as V6ReviewIssue | null) ?? "none";

  let verdict: V6ReviewVerdict = ready ? "finish" : (next ?? "finish");
  if (verdict === "research" && !isWebSearchConfigured()) {
    verdict = draft ? "revise" : "answer";
  }
  if (verdict === "clarify" && draft.length > 40) {
    verdict = "finish";
  }

  const reason =
    verdict === "finish"
      ? "Reviewed and ready."
      : issue !== "none"
        ? ISSUE_TEXT[issue]
        : REVIEW_LABELS[verdict];

  return {
    verdict,
    issue,
    reason,
    latencyMs: Date.now() - startedAt,
    source: "d1",
  };
}

export function deterministicReview(
  draft: string,
  reason = "Validated the finished layout.",
): V6Review {
  return {
    verdict: draft.trim() ? "finish" : "answer",
    issue: "none",
    reason,
    latencyMs: 0,
    source: "deterministic",
  };
}

export function revisionDirective(review: V6Review): string {
  if (review.verdict === "research") {
    return "Use the new evidence to close the missing gap, then rewrite the complete answer.";
  }
  if (review.verdict === "answer") {
    return "Write the complete finished answer now. Do not return notes or an empty response.";
  }
  if (review.verdict === "clarify") {
    return "Write one short, specific question that unblocks the work, then stop. Do not pad it with an essay.";
  }
  switch (review.issue) {
    case "missing_detail":
      return "Revise the draft to cover the missing detail or part of the request. Keep the strong parts.";
    case "too_generic":
      return "Revise the draft to use the user's actual details, numbers and constraints instead of generic advice.";
    case "unsupported":
      return "Revise the draft so every factual claim is supported by the supplied evidence, or name the uncertainty.";
    case "wrong_format":
      return "Revise the draft into the correct deliverable and format. Keep the useful content.";
    case "incomplete":
      return "Finish the work. Do not stop early or truncate the answer.";
    case "off_topic":
      return "Rewrite the draft so it answers the current request directly.";
    default:
      return "Revise the draft so it is clearly better, then return the complete finished answer.";
  }
}

