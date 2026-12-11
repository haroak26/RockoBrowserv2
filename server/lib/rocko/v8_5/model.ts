import {
  completeChat,
  isMistralConfigured,
  streamChat,
  type ChatReasoningEffort,
  type ChatProvider,
  type ChatRequest,
  type ChatToolCallDelta,
} from "../../liquid";
import type { PipelineContext } from "../shared/types";

// Mistral Small 4 (v26.03): hybrid reasoning, multimodal input and native
// function calling, Apache 2.0. Pinned by version so a `latest` alias can
// never silently repoint the writer.
const DEFAULT_MISTRAL_WRITER = "mistral-small-2603";
const DEFAULT_LIQUID_WRITER = "lfm2.5-24b-a2b";
// Provider list prices per Mtok; the EU regional endpoint bills inference at
// 1.1x list price. Mistral Small 4 lists at $0.15/$0.60 and Z.ai GLM 5.3
// Flash at $0.15/$0.50 (docs.mistral.ai/inference/pricing).
const DEFAULT_INPUT_PRICE_PER_MTOK = 0.165;
const DEFAULT_OUTPUT_PRICE_PER_MTOK = 0.66;

interface ModelPrice {
  input: number;
  output: number;
}

const MODEL_PRICES: Record<string, ModelPrice> = {
  "mistral-small-2603": {
    input: DEFAULT_INPUT_PRICE_PER_MTOK,
    output: DEFAULT_OUTPUT_PRICE_PER_MTOK,
  },
  "zai-glm-5-3-flash": {
    input: DEFAULT_INPUT_PRICE_PER_MTOK,
    output: 0.55,
  },
};

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function pricePerMillion(name: string, fallback: number): number {
  const parsed = Number.parseFloat((process.env[name] ?? "").trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function modelPrice(model: string | undefined): ModelPrice {
  const name = (model ?? "").trim().toLowerCase().replace(/^mistral\//, "");
  if (name) {
    const exact = MODEL_PRICES[name];
    if (exact) return exact;
    const prefix = Object.keys(MODEL_PRICES).find((key) => name.startsWith(key));
    if (prefix) return MODEL_PRICES[prefix] as ModelPrice;
  }
  return {
    input: DEFAULT_INPUT_PRICE_PER_MTOK,
    output: DEFAULT_OUTPUT_PRICE_PER_MTOK,
  };
}

export function addUsage(
  ctx: PipelineContext,
  usage: unknown,
  model?: string,
  stage = "model",
): void {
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
  let cost = 0;
  if (explicit) {
    cost = number(record.cost ?? record.cost_usd ?? record.costUsd);
  } else {
    const price = modelPrice(model);
    const inputPrice = pricePerMillion(
      "ROCKO_PRICE_INPUT_PER_MTOK",
      price.input,
    );
    const outputPrice = pricePerMillion(
      "ROCKO_PRICE_OUTPUT_PER_MTOK",
      price.output,
    );
    cost =
      (prompt / 1_000_000) * inputPrice +
      (completion / 1_000_000) * outputPrice;
  }
  ctx.metrics.costUsd += cost;
  const key = stage.trim() || "model";
  const byStage = (ctx.metrics.usageByStage ??= {});
  const bucket = (byStage[key] ??= {
    promptTokens: 0,
    completionTokens: 0,
    costUsd: 0,
    calls: 0,
  });
  bucket.promptTokens += prompt;
  bucket.completionTokens += completion;
  bucket.costUsd += cost;
  bucket.calls += 1;
}

/**
 * The v8.5 writer runs on Mistral Small 4 through the EU regional endpoint
 * when a Mistral key is configured. Mistral Small 4 is multimodal and
 * tool-native, so images ride in the writer turn and the writer itself
 * decides when to search. Without a Mistral key the writer falls back to
 * the Liquid 24B model with the deterministic evidence path.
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

/** One conversation message, OpenAI-compatible: text, parts, or tool flow. */
export interface WriterMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string | unknown[] | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

/** A complete tool call reconstructed from streamed argument fragments. */
export interface ToolCallRecord {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}

export type WriterStreamEvent =
  | { type: "content"; delta: string }
  | {
      type: "end";
      finishReason: string | null;
      toolCalls: ToolCallRecord[];
      usage: unknown;
    };

function request(input: {
  systemPrompt: string;
  conversation: WriterMessage[];
  maxTokens: number;
  temperature: number;
  tools?: unknown[];
  reasoningEffort?: ChatReasoningEffort;
  signal: AbortSignal;
}): ChatRequest {
  const provider = writerProvider();
  return {
    model: writerModel(),
    messages: [{ role: "system", content: input.systemPrompt }, ...input.conversation],
    provider,
    maxTokens: input.maxTokens,
    temperature: input.temperature,
    topP: 0.95,
    ...(input.tools && input.tools.length > 0 ? { tools: input.tools, toolChoice: "auto" } : {}),
    ...(provider === "mistral" && input.reasoningEffort
      ? { reasoningEffort: input.reasoningEffort }
      : {}),
    ...(provider === "liquid"
      ? { repetitionPenalty: 1.04, thinking: false }
      : {}),
    signal: input.signal,
  };
}

function mergeToolCalls(deltas: ChatToolCallDelta[]): ToolCallRecord[] {
  const calls = new Map<number, ToolCallRecord>();
  for (const call of deltas) {
    const current = calls.get(call.index) ?? { index: call.index, arguments: "" };
    if (call.id) current.id = call.id;
    if (call.name) current.name = call.name;
    if (call.arguments) current.arguments = (current.arguments ?? "") + call.arguments;
    calls.set(call.index, current);
  }
  return [...calls.values()];
}

/**
 * Streams the writer. Reasoning arrives in its own field and is dropped
 * here, never gated and never shipped; only content streams out. Tool-call
 * fragments are aggregated and delivered once, on the end event.
 */
export async function* streamWriter(input: {
  ctx: PipelineContext;
  systemPrompt: string;
  conversation: WriterMessage[];
  maxTokens: number;
  temperature: number;
  tools?: unknown[];
  reasoningEffort?: ChatReasoningEffort;
}): AsyncGenerator<WriterStreamEvent> {
  let usage: unknown = null;
  let finishReason: string | null = null;
  const toolDeltas: ChatToolCallDelta[] = [];
  for await (const chunk of streamChat(
    request({
      systemPrompt: input.systemPrompt,
      conversation: input.conversation,
      maxTokens: input.maxTokens,
      temperature: input.temperature,
      ...(input.tools ? { tools: input.tools } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      signal: input.ctx.signal,
    }),
  )) {
    if (chunk.usage) usage = chunk.usage;
    if (chunk.finishReason) finishReason = chunk.finishReason;
    // chunk.reasoning is intentionally ignored: the writer's thinking never
    // reaches the user and never needs scrubbing.
    if (chunk.toolCalls.length > 0) toolDeltas.push(...chunk.toolCalls);
    if (chunk.content) yield { type: "content", delta: chunk.content };
  }
  addUsage(input.ctx, usage);
  yield {
    type: "end",
    finishReason,
    toolCalls: mergeToolCalls(toolDeltas),
    usage,
  };
}

export async function completeWriter(input: {
  ctx: PipelineContext;
  systemPrompt: string;
  conversation: WriterMessage[];
  maxTokens: number;
  temperature: number;
}): Promise<{ text: string; finishReason: string | null }> {
  const result = await completeChat(
    request({
      systemPrompt: input.systemPrompt,
      conversation: input.conversation,
      maxTokens: input.maxTokens,
      temperature: input.temperature,
      signal: input.ctx.signal,
    }),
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
