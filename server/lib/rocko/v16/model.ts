import {
  completeChat,
  streamChat,
  type ChatReasoningEffort,
  type ChatRequest,
  type ChatResult,
  type ChatToolCallDelta,
} from "../../liquid";
import type { TurnUsageWire, V16ReasoningEffort } from "@shared/rocko-v16/events";
import { mapReasoningEffort } from "./config";

export interface V16ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface V16ToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    strict?: boolean;
  };
}

export type V16Message =
  | {
      role: "system" | "user" | "assistant";
      content: string | unknown[] | null;
      tool_calls?: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

export interface V16ModelRequest {
  messages: V16Message[];
  tools?: V16ToolSpec[];
  toolChoice?: "auto" | "none" | "required" | { name: string };
  maxTokens: number;
  temperature: number;
  reasoningEffort?: V16ReasoningEffort;
  signal: AbortSignal;
}

export interface V16ModelDelta {
  content?: string;
  reasoning?: string;
  toolCalls?: ChatToolCallDelta[];
  finishReason?: string | null;
  usage?: unknown;
}

export interface V16ModelRoundResult {
  content: string;
  reasoning: string;
  toolCalls: V16ToolCall[];
  finishReason: string | null;
  usage: unknown;
}

export interface V16ModelClient {
  readonly model: string;
  stream(request: V16ModelRequest): AsyncIterable<V16ModelDelta>;
  complete(request: V16ModelRequest): Promise<V16ModelRoundResult>;
}

function argumentsString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "{}";
  try {
    return JSON.stringify(value);
  } catch {
    return "{}";
  }
}

function wireMessages(messages: V16Message[]): unknown[] {
  const toolCallIds = new Set<string>();
  let generated = 0;
  const nextId = () => `call_v16_${++generated}`;
  return messages.map((message) => {
    if (message.role === "assistant") {
      const calls = (message.tool_calls ?? [])
        .map((call) => {
          const name = call.function.name.trim();
          if (!name) return null;
          const id = call.id || nextId();
          toolCallIds.add(id);
          return {
            id,
            type: "function" as const,
            function: {
              name,
              arguments: argumentsString(call.function.arguments),
            },
          };
        })
        .filter((call): call is NonNullable<typeof call> => call !== null);
      if (calls.length > 0) {
        return { role: "assistant", content: message.content ?? "", tool_calls: calls };
      }
      return { role: "assistant", content: message.content ?? "" };
    }
    if (message.role === "tool") {
      if (!message.tool_call_id || !toolCallIds.has(message.tool_call_id)) {
        return { role: "user", content: message.content };
      }
      return {
        role: "tool",
        tool_call_id: message.tool_call_id,
        content: message.content,
      };
    }
    return { role: message.role, content: message.content };
  });
}

function toolChoice(request: V16ModelRequest): ChatRequest["toolChoice"] {
  if (!request.tools || request.tools.length === 0) return undefined;
  if (!request.toolChoice || request.toolChoice === "none") return undefined;
  if (typeof request.toolChoice === "string") return request.toolChoice;
  return {
    type: "function",
    function: { name: request.toolChoice.name },
  };
}

function requestBody(model: string, request: V16ModelRequest): ChatRequest {
  const reasoning = mapReasoningEffort(model, request.reasoningEffort);
  return {
    model,
    provider: "mistral",
    messages: wireMessages(request.messages),
    maxTokens: request.maxTokens,
    temperature: request.temperature,
    topP: 0.95,
    ...(reasoning ? { reasoningEffort: reasoning as ChatReasoningEffort } : {}),
    ...(request.tools && request.tools.length > 0
      ? { tools: request.tools, toolChoice: toolChoice(request) }
      : {}),
    signal: request.signal,
  };
}

function assembleToolCalls(
  calls: Map<number, ChatToolCallDelta>,
): V16ToolCall[] {
  return [...calls.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => ({
      id: call.id ?? "",
      name: call.name ?? "",
      arguments: call.arguments ?? "{}",
    }))
    .filter((call) => call.name.length > 0);
}

function mergeToolDelta(
  calls: Map<number, ChatToolCallDelta>,
  delta: ChatToolCallDelta,
): void {
  const current = calls.get(delta.index) ?? { index: delta.index, arguments: "" };
  if (delta.id) current.id = delta.id;
  if (delta.name) current.name = delta.name;
  if (delta.arguments) current.arguments = (current.arguments ?? "") + delta.arguments;
  calls.set(delta.index, current);
}

export function createV16ModelClient(model: string): V16ModelClient {
  return {
    model,
    async *stream(input) {
      for await (const chunk of streamChat(requestBody(model, input))) {
        yield {
          content: chunk.content || undefined,
          reasoning: chunk.reasoning || undefined,
          toolCalls: chunk.toolCalls.length > 0 ? chunk.toolCalls : undefined,
          finishReason: chunk.finishReason,
          usage: chunk.usage ?? undefined,
        };
      }
    },
    async complete(input) {
      const result: ChatResult = await completeChat(requestBody(model, input));
      const calls = new Map<number, ChatToolCallDelta>();
      for (const call of result.toolCalls) mergeToolDelta(calls, call);
      return {
        content: result.content,
        reasoning: result.reasoning,
        toolCalls: assembleToolCalls(calls),
        finishReason: result.finishReason,
        usage: result.usage,
      };
    },
  };
}

export async function runModelRound(
  client: V16ModelClient,
  request: V16ModelRequest,
  handlers: {
    onReasoning?: (delta: string) => void;
    onContent?: (delta: string) => void;
  } = {},
): Promise<V16ModelRoundResult> {
  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let usage: unknown = null;
  const calls = new Map<number, ChatToolCallDelta>();

  for await (const delta of client.stream(request)) {
    if (delta.reasoning) {
      reasoning += delta.reasoning;
      handlers.onReasoning?.(delta.reasoning);
    }
    if (delta.content) {
      content += delta.content;
      handlers.onContent?.(delta.content);
    }
    if (delta.usage) usage = delta.usage;
    if (delta.finishReason) finishReason = delta.finishReason;
    for (const call of delta.toolCalls ?? []) mergeToolDelta(calls, call);
  }

  return {
    content,
    reasoning,
    toolCalls: assembleToolCalls(calls),
    finishReason,
    usage,
  };
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  "deepseek-v4-1-flash-1017": { input: 0.3, cached: 0.007, output: 1.2 },
  "mistral-medium-3-5": { input: 0.4, cached: 0.04, output: 2 },
};

function priceFor(model: string) {
  const clean = model.trim().toLowerCase().replace(/^mistral\//, "");
  const exact = PRICES[clean];
  if (exact) return exact;
  const prefix = Object.keys(PRICES).find((key) => clean.startsWith(key));
  return prefix ? PRICES[prefix] : { input: 0.4, cached: 0.04, output: 2 };
}

export function readUsage(value: unknown, model: string): TurnUsageWire {
  if (!value || typeof value !== "object") {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0 };
  }
  const record = value as Record<string, unknown>;
  const prompt = number(
    record.prompt_tokens ?? record.promptTokens ?? record.input_tokens,
  );
  const completion = number(
    record.completion_tokens ?? record.completionTokens ?? record.output_tokens,
  );
  const total = number(record.total_tokens ?? record.totalTokens) || prompt + completion;
  const cached = number(
    record.cached_tokens ??
      record.cachedTokens ??
      (record.prompt_tokens_details && typeof record.prompt_tokens_details === "object"
        ? (record.prompt_tokens_details as Record<string, unknown>).cached_tokens
        : 0),
  );
  const explicit =
    record.cost_usd ?? record.costUsd ?? record.cost ?? undefined;
  const price = priceFor(model);
  const inputRate = Number.parseFloat(process.env.ROCKO_V16_INPUT_PRICE_PER_MTOK ?? "");
  const outputRate = Number.parseFloat(process.env.ROCKO_V16_OUTPUT_PRICE_PER_MTOK ?? "");
  const cachedRate = Number.parseFloat(process.env.ROCKO_V16_CACHED_PRICE_PER_MTOK ?? "");
  const cost =
    explicit !== undefined
      ? number(explicit)
      : ((prompt - Math.min(cached, prompt)) / 1_000_000) *
          (Number.isFinite(inputRate) ? inputRate : price.input) +
        (cached / 1_000_000) *
          (Number.isFinite(cachedRate) ? cachedRate : price.cached) +
        (completion / 1_000_000) *
          (Number.isFinite(outputRate) ? outputRate : price.output);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: total,
    costUsd: cost,
    ...(cached > 0 ? { cachedTokens: cached } : {}),
  };
}

export function addUsage(total: TurnUsageWire, next: TurnUsageWire): TurnUsageWire {
  return {
    promptTokens: total.promptTokens + next.promptTokens,
    completionTokens: total.completionTokens + next.completionTokens,
    totalTokens: total.totalTokens + next.totalTokens,
    costUsd: total.costUsd + next.costUsd,
    ...(total.cachedTokens || next.cachedTokens
      ? { cachedTokens: (total.cachedTokens ?? 0) + (next.cachedTokens ?? 0) }
      : {}),
  };
}

export function parseToolArguments(raw: string): {
  args: Record<string, unknown>;
  error?: string;
} {
  if (!raw.trim()) return { args: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { args: {}, error: "Arguments must be a JSON object." };
    }
    return { args: parsed as Record<string, unknown> };
  } catch {
    return { args: {}, error: "Arguments are not valid JSON." };
  }
}
