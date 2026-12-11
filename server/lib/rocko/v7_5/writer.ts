import {
  AnswerStartGate,
  looksLikeReasoning,
  scrubReasoningSentences,
  stripReasoningPreamble,
  stripTrailingReasoning,
} from "@shared/reasoning";
import { maxTokensForShape, v75RepairMaxTokens } from "./config";
import {
  completeWriter,
  streamWriter,
  type WriterMessage,
} from "./model";
import type { PipelineContext } from "../shared/types";
import type { V75Plan, V75WriterResult } from "./types";
import { wordCount } from "./text";

export async function runWriter(input: {
  ctx: PipelineContext;
  plan: V75Plan;
  systemPrompt: string;
  conversation: WriterMessage[];
  streamContent: boolean;
  activityId?: string;
  turn?: number;
}): Promise<V75WriterResult> {
  const { ctx, plan } = input;
  const activityId = input.activityId ?? "draft_1";
  const turn = input.turn ?? 1;
  ctx.write({
    type: "activity",
    id: activityId,
    kind: "draft",
    label: `Writing ${plan.presentation.shapeLabel.toLowerCase()}`,
    status: "running",
    turn,
    detail: "Writing",
  });
  const startedAt = Date.now();
  const gate = new AnswerStartGate({
    task: plan.skillId,
    layout: plan.shape.id,
  });
  let draft = "";
  let finishReason: string | null = null;
  let streamed = false;
  let emittedText = "";
  let reasoningSuppressed = false;
  let lastDetailAt = 0;

  for await (const chunk of streamWriter({
    ctx,
    systemPrompt: input.systemPrompt,
    conversation: input.conversation,
    maxTokens: maxTokensForShape(plan.shape.id),
    temperature: plan.skillId === "code" ? 0.2 : 0.4,
  })) {
    if (chunk.finishReason) finishReason = chunk.finishReason;
    if (!chunk.delta) continue;
    draft += chunk.delta;
    const gated = gate.push(chunk.delta);
    if (gated.suppress) reasoningSuppressed = true;
    if (input.streamContent && gated.emit) {
      streamed = true;
      emittedText += gated.emit;
      ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
      ctx.write({ type: "content", delta: gated.emit });
    }
    const now = Date.now();
    if (now - lastDetailAt > 450) {
      lastDetailAt = now;
      ctx.write({
        type: "activity",
        id: activityId,
        kind: "draft",
        label: `Writing ${plan.presentation.shapeLabel.toLowerCase()}`,
        status: "running",
        turn,
        detail: `${wordCount(draft).toLocaleString("en-US")} words`,
      });
    }
  }

  if (!gate.hasStarted) {
    const tail = gate.drain();
    if (tail.suppress) reasoningSuppressed = true;
    if (input.streamContent && tail.emit) {
      streamed = true;
      emittedText += tail.emit;
      ctx.write({ type: "content", delta: tail.emit });
    }
  }

  draft = draft.trim();
  if (!draft && !ctx.signal.aborted) {
    ctx.metrics.modelCalls += 1;
    ctx.metrics.retries += 1;
    const rescue = await completeWriter({
      ctx,
      systemPrompt: `${input.systemPrompt}\n\nThe previous attempt returned no usable answer. Write the complete finished answer now.`,
      conversation: input.conversation,
      maxTokens: Math.min(v75RepairMaxTokens(), maxTokensForShape(plan.shape.id)),
      temperature: 0.3,
    });
    draft = rescue.text;
    finishReason = rescue.finishReason ?? finishReason;
    if (draft && input.streamContent) {
      streamed = true;
      emittedText = draft;
      ctx.write({ type: "content", delta: draft });
    }
  }

  // Post-stream scrub: the start gate only guards the opening. Remove stray
  // meta sentences, and never ship a draft that was entirely analysis.
  if (draft && !ctx.signal.aborted) {
    const gateOptions = { task: plan.skillId, layout: plan.shape.id };
    const detection = looksLikeReasoning(draft, gateOptions);
    let working = draft;
    let scrubReason = "";
    if (detection.detected) {
      working = stripReasoningPreamble(draft, gateOptions).trim();
      scrubReason = "reasoning-stripped";
    } else {
      const scrubbed = scrubReasoningSentences(draft, gateOptions);
      if (scrubbed && scrubbed !== draft) {
        working = scrubbed;
        scrubReason = "reasoning-sentences-scrubbed";
      } else if (!scrubbed) {
        working = "";
        scrubReason = "reasoning-scrub-empty";
      }
    }
    if (!working.trim()) {
      draft = "";
      ctx.metrics.fallbackReasons.push(scrubReason || "reasoning-suppressed");
    } else if (working !== draft) {
      draft = working;
      ctx.metrics.fallbackReasons.push(scrubReason);
      if (input.streamContent && !streamed) {
        streamed = true;
        emittedText = draft;
        ctx.write({ type: "content", delta: draft });
      }
    }
  }

  // Trailing compliance notes ("This answer addresses the user's request.")
  // never reach the user even when the opening was clean.
  const withoutTrailing = stripTrailingReasoning(draft);
  if (withoutTrailing !== draft && withoutTrailing.trim()) {
    draft = withoutTrailing;
    ctx.metrics.fallbackReasons.push("trailing-reasoning-stripped");
  }

  if (reasoningSuppressed && draft) {
    ctx.metrics.fallbackReasons.push("reasoning-leak-suppressed");
  }

  ctx.write({
    type: "activity",
    id: activityId,
    kind: "draft",
    label: draft ? "Wrote the answer" : "Could not write the answer",
    status: draft ? "done" : "error",
    turn,
    detail: draft
      ? `${wordCount(draft).toLocaleString("en-US")} words`
      : "Empty model response",
    latencyMs: Date.now() - startedAt,
  });

  return { text: draft, finishReason, streamed, emitted: streamed ? emittedText : null };
}
