import {
  isIdentityQuestion,
  isObviouslyLowValue,
  MARCO_IDENTITY_REPLY,
} from "../shared/guards";

export const UTILITY_CLARIFY_REPLY =
  "I'm here and ready. Tell me what you'd like to work on: ask a question, or ask me to research, write, plan or code something.";

export type UtilityVerdict =
  | { kind: "identity"; reply: string }
  | { kind: "noise"; reply: string }
  | { kind: "continue" };

/**
 * Deterministic prompt gate, layer one. Runs in microseconds, costs nothing
 * and never blocks on a model. Layer two is the `useful` question that rides
 * along in the planner decision call.
 */
export function assessUtilityLocally(input: {
  message: string;
  isNewChat: boolean;
  hasAttachments: boolean;
}): UtilityVerdict {
  if (input.hasAttachments) return { kind: "continue" };
  const text = input.message.trim().slice(0, 2_000);
  if (!text) return { kind: "continue" };
  if (isIdentityQuestion(text)) {
    return { kind: "identity", reply: MARCO_IDENTITY_REPLY };
  }
  if (isObviouslyLowValue(text, input.isNewChat)) {
    return { kind: "noise", reply: UTILITY_CLARIFY_REPLY };
  }
  return { kind: "continue" };
}
