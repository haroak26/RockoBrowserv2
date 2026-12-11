import {
  completeChat,
  isMistralConfigured,
  streamChat,
  type ChatProvider,
  type ChatRequest,
} from "../../liquid";
import type { PipelineContext } from "../shared/types";

// Mistral Small 4 (v26.03): hybrid reasoning + multimodal input, Apache 2.0.
// Pinned by version so a `latest` alias can never silently repoint the writer.
const DEFAULT_MISTRAL_WRITER = "mistral-small-2603";
const DEFAULT_LIQUID_WRITER = "lfm2.5-24b-a2b";
// Mistral Small 4 lists at $0.15/$0.60 per Mtok; the EU regional endpoint
// bills inference at 1.1x list price.
const DEFAULT_INPUT_PRICE_PER_MTOK = 0.165;
const DEFAULT_OUTPUT_PRICE_PER_MTOK = 0.66;

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function pricePerMillion(name: string, fallback: number): number {
  const parsed = Number.parseFloat((process.env[name] ?? "").trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function addUsage(ctx: PipelineContext, usage: unknown): void {
  if (!usage || typeof usage !== "object") return;
  const record = usage as Record<string, unknown>;
  const prompt = number(
    record.prompt_tokens ?? record.promptTokens ?? record.input_tokens,
  );
  const completion = number(
    record.completion_tokens ?? record.completionTokens ?? record.output_tokens,
  );
  ctx.metrics.promptTokens += prompt;
  ctx.metrics.completionTokens += completion;
  ctx.metrics.totalTokens +=
    number(record.total_tokens ?? record.totalTokens) || prompt + completion;
  const explicit =
    record.cost !== undefined ||
    record.cost_usd !== undefined ||
    record.costUsd !== undefined;
  if (explicit) {
    ctx.metrics.costUsd += number(record.cost ?? record.cost_usd ?? record.costUsd);
    return;
  }
  const inputPrice = pricePerMillion(
    "ROCKO_PRICE_INPUT_PER_MTOK",
    DEFAULT_INPUT_PRICE_PER_MTOK,
  );
  const outputPrice = pricePerMillion(
    "ROCKO_PRICE_OUTPUT_PER_MTOK",
    DEFAULT_OUTPUT_PRICE_PER_MTOK,
  );
  ctx.metrics.costUsd +=
    (prompt / 1_000_000) * inputPrice + (completion / 1_000_000) * outputPrice;
}

export interface WriterMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

/**
 * The v8 writer runs on Mistral Small 4 through the EU regional endpoint
 * when a Mistral key is configured. Every decision stays on Liquid; only
 * the reply itself is written by the stronger model. Without a Mistral key
 * the writer falls back to the Liquid 24B model.
 */
export function writerProvider(): ChatProvider {
  const configured = (process.env.ROCKO_WRITER_MODEL ?? "").trim();
  if (configured.startsWith("liquid/")) return "liquid";
  if (configured.startsWith("mistral/")) return "mistral";
  return isMistralConfigured() ? "mistral" : "liquid";
}

export function writerModel(): string {
  const configured = (process.env.ROCKO_WRITER_MODEL ?? "").trim();
  if (configured) {
    return configured.replace(/^(?:liquid|mistral)\//, "");
  }
  return writerProvider() === "mistral" ? DEFAULT_MISTRAL_WRITER : DEFAULT_LIQUID_WRITER;
}

function request(
  systemPrompt: string,
  conversation: WriterMessage[],
  maxTokens: number,
  temperature: number,
  signal: AbortSignal,
): ChatRequest {
  const provider = writerProvider();
  return {
    model: writerModel(),
    messages: [{ role: "system", content: systemPrompt }, ...conversation],
    provider,
    maxTokens,
    temperature,
    topP: 0.95,
    ...(provider === "liquid"
      ? { repetitionPenalty: 1.04, thinking: false }
      : {}),
    signal,
  };
}

export interface WriterStreamChunk {
  delta: string;
  finishReason: string | null;
}

export async function* streamWriter(input: {
  ctx: PipelineContext;
  systemPrompt: string;
  conversation: WriterMessage[];
  maxTokens: number;
  temperature: number;
}): AsyncGenerator<WriterStreamChunk> {
  let usage: unknown = null;
  let finishReason: string | null = null;
  for await (const chunk of streamChat(
    request(
      input.systemPrompt,
      input.conversation,
      input.maxTokens,
      input.temperature,
      input.ctx.signal,
    ),
  )) {
    if (chunk.usage) usage = chunk.usage;
    if (chunk.finishReason) finishReason = chunk.finishReason;
    if (chunk.reasoning) {
      // v8 never exposes writer reasoning. The start gate contains leaks.
    }
    if (chunk.content) yield { delta: chunk.content, finishReason };
  }
  addUsage(input.ctx, usage);
  yield { delta: "", finishReason };
}

export async function completeWriter(input: {
  ctx: PipelineContext;
  systemPrompt: string;
  conversation: WriterMessage[];
  maxTokens: number;
  temperature: number;
}): Promise<{ text: string; finishReason: string | null }> {
  const result = await completeChat(
    request(
      input.systemPrompt,
      input.conversation,
      input.maxTokens,
      input.temperature,
      input.ctx.signal,
    ),
  );
  addUsage(input.ctx, result.usage);
  return { text: result.content.trim(), finishReason: result.finishReason };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

export function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}
