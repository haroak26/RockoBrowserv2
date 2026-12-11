import { liquidConfig, runDecision } from "../../liquid";
import { readChoice, readNoul } from "../shared/decision";

const VERDICTS = ["addressed", "incomplete", "incorrect", "off_topic"] as const;
type Verdict = (typeof VERDICTS)[number];

export interface RetryCheck {
  retry: boolean;
  reason: string | null;
  probability: number | null;
  verdict: Verdict | null;
  source: "d1" | "fallback";
}

function blockedReason(verdict: Verdict | null, hadFeedback: boolean): string {
  if (hadFeedback) {
    return "The checker still thinks a retry would repeat the same answer. Try a follow-up that asks for the specific information you need instead.";
  }
  if (verdict === "incomplete") {
    return "The answer already covers the request. A retry would likely repeat it; ask a follow-up for the specific extra detail you need.";
  }
  if (verdict === "off_topic") {
    return "The checker thinks the answer already targets the request, so a retry would likely repeat it. Try a follow-up that narrows down what you expected.";
  }
  return "The answer already addresses your request, so a retry would likely repeat it. If something specific is missing, ask a follow-up for that detail.";
}

/**
 * Cheap Liquid decision gate for the Regenerate button. A retry should only
 * happen when a fresh attempt could plausibly do better; when the decision
 * service is unavailable we fail open so the user is never blocked by an
 * outage.
 */
export async function checkRetryDecision(input: {
  prompt: string;
  answer: string;
  reason?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<RetryCheck> {
  const fallback: RetryCheck = {
    retry: true,
    reason: null,
    probability: null,
    verdict: null,
    source: "fallback",
  };
  if (!liquidConfig()) return fallback;

  const decision = await runDecision({
    state: {
      prompt: input.prompt.slice(0, 4_000),
      answer: input.answer.slice(0, 12_000),
      ...(input.reason
        ? { user_disagreement: input.reason.slice(0, 1_500) }
        : {}),
    },
    questions: {
      retry: {
        type: "noul",
        instructions:
          "Should this answer be regenerated? Judge only whether a fresh attempt could plausibly satisfy the request better. Do not retry merely because the answer could be improved. If the user explained why the answer is insufficient, weigh that explanation heavily and allow a retry when the explanation points to concrete missing or wrong content.",
        criteria: {
          true: "The answer misses part of the request, contains a clear factual or arithmetic error, ignores an explicit instruction, or the user gives a specific, concrete reason the answer is inadequate.",
          false: "The answer reasonably addresses the request and a regeneration would likely repeat the same content.",
        },
      },
      verdict: {
        type: "choice",
        instructions: "How well does the answer satisfy the request?",
        criteria: {
          addressed: "It answers the request substantially.",
          incomplete: "It answers only part of the request or stops early.",
          incorrect: "It contains a clear factual or arithmetic error.",
          off_topic: "It answers a different request.",
        },
      },
    },
    ...(input.signal ? { signal: input.signal } : {}),
    timeoutMs: input.timeoutMs ?? 2_500,
  });
  if (!decision) return fallback;

  const probability = readNoul(decision.answers.retry);
  const verdict = readChoice(decision.answers.verdict, VERDICTS) as Verdict | null;
  if (probability === null) return fallback;

  const retry = probability >= 0.5;
  return {
    retry,
    reason: retry ? null : blockedReason(verdict, Boolean(input.reason)),
    probability,
    verdict,
    source: "d1",
  };
}
