import {
  isIdentityQuestion,
  isObviouslyLowValue,
  MARCO_IDENTITY_REPLY,
} from "../shared/guards";
import { v85PlanTimeoutMs } from "./config";
import { decide, readNoul } from "./decision";
import { addUsage } from "./model";
import type { ChatAttachment, ChatTurnMessage, PipelineContext } from "../shared/types";

export const UTILITY_CLARIFY_REPLY =
  "I'm here and ready. Tell me what you'd like to work on: ask a question, or ask me to research, write, plan or code something.";

export type UtilityVerdict =
  | { kind: "identity"; reply: string }
  | { kind: "noise"; reply: string }
  | { kind: "continue" };

/**
 * Deterministic prompt gate, layer one. Runs in microseconds, costs nothing
 * and never blocks on a model. The d1 usefulness question is layer two.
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

function attachmentSummaries(attachments: ChatAttachment[]): unknown[] {
  return attachments.slice(0, 6).map((attachment) => ({
    name: attachment.name,
    kind: attachment.kind,
    type: attachment.type,
    preview: attachment.text?.slice(0, 400) ?? null,
  }));
}

/**
 * Layer two: one d1.2-ultra call answers a single question, is this message
 * worth a writer call at all? Routing is not asked here; the writer routes
 * itself with tools. Misses, timeouts and missing keys fail open.
 */
export async function assessUsefulWithD1(input: {
  message: string;
  history: ChatTurnMessage[];
  attachments: ChatAttachment[];
  ctx: PipelineContext;
}): Promise<{ lowValue: boolean; source: "d1" | "fallback" }> {
  const result = await decide({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      new_chat: input.history.length === 0,
      conversation: input.history.slice(-6).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 600),
      })),
      attachments: attachmentSummaries(input.attachments),
    },
    questions: {
      useful: {
        type: "noul",
        instructions: [
          "Is this message a clear, useful request the assistant can act on and answer substantively?",
          input.history.length === 0
            ? "This is the first message in a new chat, so be strict: bare greetings, random input, tests and content-free single words are not useful. A single topic word that names something to explain, such as 'midterms' or 'inflation', can be useful."
            : "This is a follow-up in an existing conversation, so short clarifications, follow-ups, thanks and conversational replies can be useful.",
        ].join(" "),
        criteria: {
          true: "A clear question, task or useful follow-up that can produce a substantive answer.",
          false: "Noise, a test, random input, a bare greeting or a message with no actionable content.",
        },
      },
    },
    signal: input.ctx.signal,
    timeoutMs: v85PlanTimeoutMs(),
  });

  if (!result) return { lowValue: false, source: "fallback" };
  input.ctx.metrics.decisionCalls += 1;
  addUsage(input.ctx, result.usage);
  const useful = readNoul(result.answers.useful);
  if (useful === null) return { lowValue: false, source: "fallback" };
  const floor = input.history.length === 0 ? 0.55 : 0.35;
  return { lowValue: useful < floor, source: "d1" };
}
