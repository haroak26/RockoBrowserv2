import type { ChatTurnMessage, ChatAttachment, PipelineContext } from "../shared/types";
import { v8PlanTimeoutMs } from "./config";
import { decide, readChoice, readConfidence, readNoul } from "./decision";
import { addUsage } from "./model";
import type { TurnSignals } from "./signals";

export type TurnRoute = "direct" | "web";

export interface TurnPlan {
  route: TurnRoute;
  /** True when the decision model rated the message below the usefulness floor. */
  lowValue: boolean;
  source: "d1" | "fallback";
  confidence: number;
  latencyMs: number;
  fastPath: boolean;
}

const ROUTES: readonly TurnRoute[] = ["direct", "web"];

function attachmentSummaries(attachments: ChatAttachment[]): unknown[] {
  return attachments.slice(0, 6).map((attachment) => ({
    name: attachment.name,
    kind: attachment.kind,
    type: attachment.type,
    preview: attachment.text?.slice(0, 400) ?? null,
  }));
}

/**
 * One decision call per turn. It answers two questions in a single pass:
 * does this turn need live web sources, and is the message worth a writer
 * call at all? The state carries the recent conversation so a follow-up is
 * judged in the context it continues.
 */
export async function planTurn(input: {
  message: string;
  history: ChatTurnMessage[];
  signals: TurnSignals;
  attachments: ChatAttachment[];
  ctx: PipelineContext;
}): Promise<TurnPlan> {
  const startedAt = Date.now();
  const { signals } = input;
  const build = (plan: {
    route: TurnRoute;
    lowValue: boolean;
    source: "d1" | "fallback";
    confidence: number;
    fastPath: boolean;
  }): TurnPlan => ({
    route: plan.route,
    lowValue: plan.lowValue,
    source: plan.source,
    confidence: plan.confidence,
    latencyMs: Date.now() - startedAt,
    fastPath: plan.fastPath,
  });

  // Deterministic routing for the obvious cases: zero model calls, zero
  // latency. Anything ambiguous or conversational gets the decision call.
  if (signals.explicitUrl || signals.wantsLiveEvidence) {
    return build({
      route: "web",
      lowValue: false,
      source: "fallback",
      confidence: 0.9,
      fastPath: false,
    });
  }
  if (
    !signals.isFollowUp &&
    signals.wordCount > 0 &&
    signals.wordCount <= 40 &&
    input.attachments.length === 0
  ) {
    return build({
      route: "direct",
      lowValue: false,
      source: "fallback",
      confidence: 0.86,
      fastPath: true,
    });
  }

  const result = await decide({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      new_chat: input.history.length === 0,
      short_follow_up: signals.isFollowUp,
      conversation: input.history.slice(-6).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 600),
      })),
      attachments: attachmentSummaries(input.attachments),
    },
    questions: {
      route: {
        type: "choice",
        instructions:
          "Does answering this message need live web sources? Choose web when the answer depends on current, changing or externally verifiable facts, or when the message follows up on a research thread. Choose direct when durable knowledge or the conversation so far is enough.",
        criteria: {
          direct: "Durable knowledge or the conversation so far is enough.",
          web: "The answer depends on current or externally verifiable facts.",
        },
      },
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
    timeoutMs: v8PlanTimeoutMs(),
  });

  if (result) {
    input.ctx.metrics.decisionCalls += 1;
    addUsage(input.ctx, result.usage);
  }

  const routeRaw = readChoice(result?.answers.route, ROUTES);
  const usefulRaw = readNoul(result?.answers.useful);
  const usefulFloor = input.history.length === 0 ? 0.55 : 0.35;
  const lowValue = usefulRaw !== null && usefulRaw < usefulFloor;
  const usedDecision = Boolean(result && (routeRaw || usefulRaw !== null));
  const route: TurnRoute =
    routeRaw === "web" || routeRaw === "direct"
      ? routeRaw
      : signals.wantsLiveEvidence
        ? "web"
        : "direct";
  return build({
    route,
    lowValue,
    source: usedDecision ? "d1" : "fallback",
    confidence: usedDecision
      ? Math.max(0.5, Math.min(0.98, readConfidence(result?.answers.route) ?? 0.8))
      : 0.62,
    fastPath: false,
  });
}
