import { detectOutputLeak } from "@shared/privacy-protocol";
import type { MarcoConversationMessage } from "../shared/events";
import type { PipelineContext } from "../shared/types";
import { streamModel } from "../shared/model";
import { StreamingGuard } from "./guard";
import type { V4PromptOptions } from "./prompts";

export interface WriterResult {
  text: string;
  reasoning: string;
  finishReason: string | null;
  blocked: boolean;
  emitted: boolean;
}

export interface WriterInput extends V4PromptOptions {
  prompt: string;
}

export async function streamWriter(
  conversation: MarcoConversationMessage[],
  options: WriterInput,
  ctx: PipelineContext,
  addUsage: (usage: unknown) => void,
): Promise<WriterResult> {
  const guard = new StreamingGuard(options.plan.format);
  let raw = "";
  let emittedText = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let blocked = false;
  let emitted = false;

  ctx.metrics.modelCalls += 1;
  const stream = streamModel(conversation, ctx.signal, {
    systemPrompt: options.prompt,
    thinking: options.plan.thinking,
    maxTokens: options.maxTokens,
    temperature:
      options.plan.lane === "research"
        ? 0.35
        : options.plan.format === "code"
          ? 0.3
          : 0.6,
  });

  for await (const event of stream) {
    if (event.type === "usage") {
      addUsage(event.usage);
      continue;
    }
    if (event.type === "reasoning") {
      reasoning += event.delta;
      continue;
    }
    if (event.type !== "content") continue;
    raw += event.delta;
    const delta = guard.push(event.delta);
    if (delta) {
      emittedText += delta;
      emitted = true;
      ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
      ctx.write({ type: "content", delta });
    }
    if (detectOutputLeak(raw)) {
      blocked = true;
      ctx.write({
        type: "error",
        code: "output_safety",
        message: "This response was blocked by the Output Safety Protocol.",
      });
      ctx.abort();
      break;
    }
  }

  if (!blocked && !ctx.signal.aborted) {
    const tail = guard.drain();
    if (tail) {
      emittedText += tail;
      emitted = true;
      ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
      ctx.write({ type: "content", delta: tail });
    }
  }

  if (!emittedText && reasoning.trim()) {
    return { text: "", reasoning, finishReason, blocked, emitted };
  }

  return { text: emittedText, reasoning, finishReason, blocked, emitted };
}
