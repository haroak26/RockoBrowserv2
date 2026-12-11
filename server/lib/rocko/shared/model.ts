import { randomUUID } from "node:crypto";
import {
  chatMaxTokens,
  chatModel,
  completeChat,
  streamChat,
  type ChatToolCallDelta,
  type ChatToolChoice,
} from "../../liquid";
import type {
  MarcoConversationMessage,
  MarcoStreamEvent,
  MarcoToolCall,
  MarcoToolDefinition,
} from "./events";
import {
  stripEmDashes,
  stripInvisible,
  stripThinkTags,
  ThinkStreamSplitter,
} from "./text";

function timeoutFromEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 300_000
    ? parsed
    : fallback;
}

const FIRST_TOKEN_TIMEOUT_MS = timeoutFromEnv("ROCKO_FIRST_TOKEN_TIMEOUT_MS", 30_000);
const STREAM_TIMEOUT_MS = timeoutFromEnv("ROCKO_STREAM_TIMEOUT_MS", 120_000);
const COMPLETE_TIMEOUT_MS = timeoutFromEnv("ROCKO_COMPLETE_TIMEOUT_MS", 60_000);

function timeoutSignal(signal: AbortSignal, ms: number): {
  signal: AbortSignal;
  abort: () => void;
  clear: () => void;
} {
  const controller = new AbortController();
  const forward = () => controller.abort();
  if (signal.aborted) controller.abort();
  signal.addEventListener("abort", forward, { once: true });
  const timer = setTimeout(() => controller.abort(), ms);
  timer.unref?.();
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    clear: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", forward);
    },
  };
}

export interface ModelOptions {
  systemPrompt: string;
  thinking?: boolean;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  repetitionPenalty?: number;
  tools?: MarcoToolDefinition[];
  toolChoice?: ChatToolChoice;
}

function messagesWithSystem(
  conversation: MarcoConversationMessage[],
  systemPrompt: string,
): unknown[] {
  return [{ role: "system", content: systemPrompt }, ...conversation];
}

function mergeToolCalls(
  store: Map<number, { id?: string; name?: string; arguments: string }>,
  deltas: ChatToolCallDelta[],
): void {
  for (const delta of deltas) {
    const current = store.get(delta.index) ?? { arguments: "" };
    if (delta.id) current.id = delta.id;
    if (delta.name) current.name = delta.name;
    if (delta.arguments) current.arguments += delta.arguments;
    store.set(delta.index, current);
  }
}

export function collectedToolCalls(
  store: Map<number, { id?: string; name?: string; arguments: string }>,
): MarcoToolCall[] {
  return [...store.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => ({
      id: call.id || `call_${randomUUID()}`,
      name: call.name || "web_search",
      arguments: call.arguments,
    }));
}

export async function* streamModel(
  conversation: MarcoConversationMessage[],
  signal: AbortSignal,
  options: ModelOptions,
): AsyncGenerator<MarcoStreamEvent> {
  const splitter = new ThinkStreamSplitter();
  const toolCalls = new Map<number, { id?: string; name?: string; arguments: string }>();
  const requestSignal = timeoutSignal(signal, STREAM_TIMEOUT_MS);
  const firstToken = setTimeout(
    () => requestSignal.abort(),
    FIRST_TOKEN_TIMEOUT_MS,
  );
  firstToken.unref?.();
  let sawChunk = false;

  try {
  for await (const chunk of streamChat({
    model: chatModel(),
    messages: messagesWithSystem(conversation, options.systemPrompt),
    tools: options.tools?.length ? options.tools : undefined,
    toolChoice: options.tools?.length ? options.toolChoice : undefined,
    temperature: options.temperature ?? 0.7,
    topP: options.topP ?? 0.95,
    repetitionPenalty: options.repetitionPenalty,
    thinking: options.thinking ?? false,
    maxTokens: options.maxTokens ?? chatMaxTokens(),
    signal: requestSignal.signal,
  })) {
    sawChunk = true;
    clearTimeout(firstToken);
    mergeToolCalls(toolCalls, chunk.toolCalls);
    const reasoning = stripInvisible(stripEmDashes(stripThinkTags(chunk.reasoning)));
    if (reasoning) yield { type: "reasoning", delta: reasoning };

    if (chunk.content) {
      for (const part of splitter.push(chunk.content)) {
        yield { type: part.channel, delta: stripInvisible(stripEmDashes(part.delta)) };
      }
    }
    if (chunk.usage) yield { type: "usage", usage: chunk.usage };
  }

  for (const part of splitter.flush()) {
    yield { type: part.channel, delta: stripInvisible(stripEmDashes(part.delta)) };
  }
  for (const call of collectedToolCalls(toolCalls)) {
    yield { type: "tool_call", call };
  }
  } finally {
    if (!sawChunk) clearTimeout(firstToken);
    requestSignal.clear();
  }
}

export async function completeModel(
  conversation: MarcoConversationMessage[],
  signal: AbortSignal,
  options: ModelOptions,
): Promise<{
  content: string;
  reasoning: string;
  toolCalls: MarcoToolCall[];
  usage: unknown;
  finishReason: string | null;
}> {
  const requestSignal = timeoutSignal(signal, COMPLETE_TIMEOUT_MS);
  try {
  const result = await completeChat({
    model: chatModel(),
    messages: messagesWithSystem(conversation, options.systemPrompt),
    tools: options.tools?.length ? options.tools : undefined,
    toolChoice: options.tools?.length ? options.toolChoice : undefined,
    temperature: options.temperature ?? 0.4,
    topP: options.topP ?? 0.95,
    repetitionPenalty: options.repetitionPenalty,
    thinking: options.thinking ?? false,
    maxTokens: options.maxTokens ?? chatMaxTokens(),
    signal: requestSignal.signal,
  });

  const store = new Map<number, { id?: string; name?: string; arguments: string }>();
  for (const call of result.toolCalls) {
    mergeToolCalls(store, [call]);
  }

  return {
    content: stripInvisible(stripEmDashes(stripThinkTags(result.content))).trim(),
    reasoning: stripInvisible(stripEmDashes(stripThinkTags(result.reasoning))).trim(),
    toolCalls: collectedToolCalls(store),
    usage: result.usage,
    finishReason: result.finishReason,
  };
  } finally {
    requestSignal.clear();
  }
}
