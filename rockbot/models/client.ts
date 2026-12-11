import type { ModelEndpoint } from "../config";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface AssistantToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatContent = string | null | ChatContentPart[];

export interface ChatMessage {
  role: ChatRole;
  content: ChatContent;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
  tool_call_id?: string;
}

export interface ToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    strict?: boolean;
  };
}

export type ModelChunk =
  | { kind: "text"; delta: string }
  | { kind: "reasoning"; delta: string }
  | {
      kind: "tool_call";
      index: number;
      id?: string;
      name?: string;
      arguments?: string;
    }
  | { kind: "usage"; usage: Record<string, number> }
  | { kind: "done"; finishReason: string | null };

export interface StreamOptions {
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high" | "max";
  responseFormat?: { type: "json_object" } | { type: "text" };
  stopEvent?: { readonly isSet?: () => boolean; wait?: () => Promise<void> };
  signal?: AbortSignal;
}

export interface ModelClient {
  readonly endpoint: ModelEndpoint;
  readonly model: string;
  stream(
    messages: ChatMessage[],
    tools?: ToolSpec[] | null,
    options?: StreamOptions,
  ): AsyncIterable<ModelChunk>;
}

export interface AssistantMessage {
  content: string;
  reasoning: string;
  toolCalls: AssistantToolCall[];
  finishReason: string | null;
  usage: Record<string, number>;
}

function reasoningText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const record = part as Record<string, unknown>;
          if (typeof record.text === "string") return record.text;
          if (typeof record.reasoning === "string") return record.reasoning;
        }
        return "";
      })
      .join("");
  }
  return "";
}

export function messageText(content: ChatContent): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") {
        const record = part as Record<string, unknown>;
        if (typeof record.text === "string") return record.text;
        if (typeof record.content === "string") return record.content;
      }
      return "";
    })
    .join("");
}

function argumentsText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

interface ParsedChoice {
  text: string;
  reasoning: string;
  toolCalls: { index: number; id?: string; name?: string; arguments?: string }[];
  finishReason: string | null;
  usage: Record<string, number> | null;
}

function normalizeUsage(value: unknown): Record<string, number> | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const output: Record<string, number> = {};
  for (const key of [
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
    "promptTokens",
    "completionTokens",
    "totalTokens",
    "cached_tokens",
  ]) {
    if (typeof record[key] === "number") output[key] = record[key];
  }
  return Object.keys(output).length > 0 ? output : null;
}

function parseChunk(payload: string): ParsedChoice | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const root = parsed as Record<string, unknown>;
  const usage = normalizeUsage(root.usage);
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = choices[0];
  if (!first || typeof first !== "object") {
    return usage
      ? {
          text: "",
          reasoning: "",
          toolCalls: [],
          finishReason: null,
          usage,
        }
      : null;
  }
  const choice = first as Record<string, unknown>;
  const delta =
    choice.delta && typeof choice.delta === "object"
      ? (choice.delta as Record<string, unknown>)
      : {};
  const message =
    choice.message && typeof choice.message === "object"
      ? (choice.message as Record<string, unknown>)
      : {};
  const source = Object.keys(delta).length > 0 ? delta : message;
  const calls: ParsedChoice["toolCalls"] = [];
  if (Array.isArray(source.tool_calls)) {
    source.tool_calls.forEach((entry, fallbackIndex) => {
      if (!entry || typeof entry !== "object") return;
      const call = entry as Record<string, unknown>;
      const fn =
        call.function && typeof call.function === "object"
          ? (call.function as Record<string, unknown>)
          : {};
      calls.push({
        index: typeof call.index === "number" ? call.index : fallbackIndex,
        id: typeof call.id === "string" && call.id ? call.id : undefined,
        name: typeof fn.name === "string" && fn.name ? fn.name : undefined,
        arguments: argumentsText(fn.arguments),
      });
    });
  }
  const text =
    contentText(source.content) ||
    (Array.isArray(choice.logprobs) ? "" : contentText(message.content));
  const reasoning =
    reasoningText(source.reasoning_content) ||
    reasoningText(source.reasoning) ||
    reasoningText(source.reasoning_details) ||
    reasoningText(message.reasoning_content) ||
    reasoningText(message.reasoning);
  return {
    text,
    reasoning,
    toolCalls: calls,
    finishReason:
      typeof choice.finish_reason === "string" ? choice.finish_reason : null,
    usage,
  };
}

function chatCompletionsUrl(endpoint: ModelEndpoint): string {
  const base = endpoint.baseUrl.replace(/\/+$/, "");
  if (/\/v1$/.test(base) || /\/openai\/v1$/.test(base)) {
    return `${base}/chat/completions`;
  }
  if (endpoint.provider === "liquid") {
    return `${base}/openai/v1/chat/completions`;
  }
  if (endpoint.provider === "mistral") {
    return /api\.eu\.mistral\.ai/i.test(base)
      ? `${base}/openai/v1/chat/completions`
      : `${base}/v1/chat/completions`;
  }
  return `${base}/v1/chat/completions`;
}

function requestBody(
  endpoint: ModelEndpoint,
  messages: ChatMessage[],
  tools: ToolSpec[] | null | undefined,
  options: StreamOptions,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: endpoint.model,
    messages,
    stream: true,
    ...(endpoint.provider === "liquid"
      ? {}
      : { stream_options: { include_usage: true } }),
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 4_096,
  };
  if (options.reasoningEffort && options.reasoningEffort !== "none") {
    let effort = options.reasoningEffort;
    const model = endpoint.model.toLowerCase();
    if (model.includes("deepseek") && effort === "medium") effort = "high";
    if (/mistral-medium|mistral-large|magistral/.test(model) && effort === "max") {
      effort = "high";
    }
    body.reasoning_effort = effort;
  }
  if (options.responseFormat && endpoint.provider !== "liquid") {
    body.response_format = options.responseFormat;
  }
  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  return body;
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/**
 * OpenAI-compatible streaming client. Works with Mistral, Liquid, Ollama and
 * OpenAI by changing only the endpoint. Tool call deltas are passed through
 * untouched; `collect()` assembles them.
 */
export class OpenAICompatibleClient implements ModelClient {
  constructor(readonly endpoint: ModelEndpoint) {}

  get model(): string {
    return this.endpoint.model;
  }

  async *stream(
    messages: ChatMessage[],
    tools?: ToolSpec[] | null,
    options: StreamOptions = {},
  ): AsyncIterable<ModelChunk> {
    if (!this.endpoint.apiKey && this.endpoint.provider !== "ollama") {
      throw new Error(
        `${this.endpoint.provider === "liquid" ? "LIQUID_API_KEY" : "MISTRAL_API_KEY"} is not configured.`,
      );
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const stopTimer = options.stopEvent
      ? setInterval(() => {
          if (options.stopEvent?.isSet?.()) abort();
        }, 100)
      : null;
    stopTimer?.unref?.();
    try {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (attempt > 0) {
          const delay = Math.round(400 * 2 ** (attempt - 1) + Math.random() * 250);
          await sleep(delay);
          if (controller.signal.aborted) break;
        }
        try {
          const response = await fetch(
            chatCompletionsUrl(this.endpoint),
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${this.endpoint.apiKey || "ollama"}`,
                "Content-Type": "application/json",
                Accept: "text/event-stream",
                "Accept-Encoding": "identity",
                "Cache-Control": "no-cache",
              },
              body: JSON.stringify(requestBody(this.endpoint, messages, tools, options)),
              signal: controller.signal,
            },
          );
          if (!response.ok) {
            const detail = (await response.text().catch(() => "")).slice(0, 500);
            const error = new Error(
              `${this.endpoint.provider} returned ${response.status}${
                detail ? `: ${detail}` : ""
              }`,
            );
            if (isRetryable(response.status) && attempt < 3) {
              lastError = error;
              continue;
            }
            throw error;
          }
          if (!response.body) throw new Error("The model returned an empty stream.");
          yield* this.readStream(response.body);
          return;
        } catch (error) {
          if (controller.signal.aborted) return;
          lastError = error;
          if (attempt >= 3) throw error;
        }
      }
      if (lastError) throw lastError;
    } finally {
      if (stopTimer) clearInterval(stopTimer);
      options.signal?.removeEventListener("abort", abort);
    }
  }

  private async *readStream(
    body: ReadableStream<Uint8Array>,
  ): AsyncIterable<ModelChunk> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const payload = block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n")
            .trim();
          if (payload && payload !== "[DONE]") {
            for (const chunk of this.chunksFromPayload(payload)) yield chunk;
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
      const tail = buffer.trim();
      if (tail.startsWith("data:")) {
        const payload = tail.slice(5).trim();
        if (payload && payload !== "[DONE]") {
          for (const chunk of this.chunksFromPayload(payload)) yield chunk;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  private chunksFromPayload(payload: string): ModelChunk[] {
    const parsed = parseChunk(payload);
    if (!parsed) return [];
    const chunks: ModelChunk[] = [];
    if (parsed.reasoning) chunks.push({ kind: "reasoning", delta: parsed.reasoning });
    if (parsed.text) chunks.push({ kind: "text", delta: parsed.text });
    for (const call of parsed.toolCalls) {
      chunks.push({ kind: "tool_call", ...call });
    }
    if (parsed.usage) chunks.push({ kind: "usage", usage: parsed.usage });
    if (parsed.finishReason) {
      chunks.push({ kind: "done", finishReason: parsed.finishReason });
    }
    return chunks;
  }
}

export function mergeToolDelta(
  calls: Map<number, AssistantToolCall>,
  delta: { index: number; id?: string; name?: string; arguments?: string },
): AssistantToolCall {
  const current =
    calls.get(delta.index) ??
    { id: "", name: "", arguments: "" };
  if (delta.id) current.id = delta.id;
  if (delta.name) current.name = delta.name;
  if (delta.arguments) current.arguments += delta.arguments;
  calls.set(delta.index, current);
  return current;
}

export function assembleToolCalls(
  calls: Map<number, AssistantToolCall>,
): AssistantToolCall[] {
  return [...calls.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => ({
      id: call.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: call.name,
      arguments: call.arguments.trim() || "{}",
    }))
    .filter((call) => call.name.length > 0);
}

export async function collect(
  stream: AsyncIterable<ModelChunk>,
  handlers: {
    onText?: (delta: string) => void | Promise<void>;
    onReasoning?: (delta: string) => void | Promise<void>;
    onToolCall?: (
      delta: { index: number; id?: string; name?: string; arguments?: string },
      call: AssistantToolCall,
    ) => void | Promise<void>;
  } = {},
): Promise<AssistantMessage> {
  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let usage: Record<string, number> = {};
  const calls = new Map<number, AssistantToolCall>();
  for await (const chunk of stream) {
    if (chunk.kind === "text") {
      content += chunk.delta;
      await handlers.onText?.(chunk.delta);
    } else if (chunk.kind === "reasoning") {
      reasoning += chunk.delta;
      await handlers.onReasoning?.(chunk.delta);
    } else if (chunk.kind === "tool_call") {
      const current = mergeToolDelta(calls, chunk);
      await handlers.onToolCall?.(chunk, current);
    } else if (chunk.kind === "usage") {
      usage = { ...usage, ...chunk.usage };
    } else if (chunk.kind === "done") {
      finishReason = chunk.finishReason;
    }
  }
  return {
    content,
    reasoning,
    toolCalls: assembleToolCalls(calls),
    finishReason,
    usage,
  };
}

/** Complete without streaming; used by the router and verifier. */
export async function complete(
  client: ModelClient,
  messages: ChatMessage[],
  options: StreamOptions = {},
): Promise<AssistantMessage> {
  return collect(client.stream(messages, null, options));
}
