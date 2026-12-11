export const DEFAULT_CHAT_MODEL = "lfm3-1.7b";
export const DEFAULT_FAST_MODEL = "lfm3-1.7b";
export const DEFAULT_DECISION_MODEL = "d1.2-ultra";
export const DEFAULT_DECISION_FALLBACK_MODEL = "d1.2";
const DEFAULT_BASE_URL = "https://api.liquid.ai";
// EU regional inference endpoint: inference runs on EU infrastructure
// (billed at 1.1x list price). Override with MISTRAL_BASE_URL for the
// global endpoint.
const DEFAULT_MISTRAL_BASE_URL = "https://api.eu.mistral.ai";
const DEFAULT_MAX_TOKENS = 8_192;

export type ChatProvider = "liquid" | "mistral";

export interface LiquidConfig {
  apiKey: string;
  baseUrl: string;
}

interface ChatConfig extends LiquidConfig {
  label: string;
  provider: ChatProvider;
}

export class LiquidError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = "LiquidError";
    this.status = status;
    this.code = code;
  }
}

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function liquidConfig(): LiquidConfig | null {
  const apiKey = env("LIQUID_API_KEY");
  if (!apiKey) return null;
  const baseUrl = (env("LIQUID_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
  return { apiKey, baseUrl };
}

export function isLiquidConfigured(): boolean {
  return liquidConfig() !== null;
}

export function mistralConfig(): LiquidConfig | null {
  const apiKey = env("MISTRAL_API_KEY");
  if (!apiKey) return null;
  const baseUrl = (env("MISTRAL_BASE_URL") || DEFAULT_MISTRAL_BASE_URL).replace(/\/+$/, "");
  return { apiKey, baseUrl };
}

export function isMistralConfigured(): boolean {
  return mistralConfig() !== null;
}

function chatConfig(provider: ChatProvider): ChatConfig | null {
  if (provider === "mistral") {
    const config = mistralConfig();
    return config ? { ...config, label: "Mistral AI", provider } : null;
  }
  const config = liquidConfig();
  return config ? { ...config, label: "Liquid AI", provider } : null;
}

export function chatModel(): string {
  return env("ROCKO_MODEL") || DEFAULT_CHAT_MODEL;
}

export function fastModel(): string {
  return env("ROCKO_FAST_MODEL") || DEFAULT_FAST_MODEL;
}

function normalizeDecisionModel(model: string): string {
  return model.startsWith("liquid/") ? model.slice("liquid/".length) : model;
}

export function decisionModel(): string {
  return normalizeDecisionModel(env("ROCKO_DECISION_MODEL") || DEFAULT_DECISION_MODEL);
}

export function decisionFallbackModel(): string | null {
  const model = normalizeDecisionModel(
    env("ROCKO_DECISION_MODEL_FALLBACK") || DEFAULT_DECISION_FALLBACK_MODEL,
  );
  return model && model !== decisionModel() ? model : null;
}

export function visionModel(): string {
  const model = env("ROCKO_VISION_MODEL") || "lfm3-vl-2b";
  return model.startsWith("liquid/") ? model.slice("liquid/".length) : model;
}

export function visionModelFallback(): string | null {
  const model = env("ROCKO_VISION_MODEL_FALLBACK") || "lfm3-omni-2b";
  const clean = model.startsWith("liquid/") ? model.slice("liquid/".length) : model;
  return clean !== visionModel() ? clean : null;
}

export function chatMaxTokens(): number {
  const parsed = Number.parseInt(env("ROCKO_MAX_TOKENS"), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_TOKENS;
}

export function chatThinking(): boolean {
  const value = env("ROCKO_THINKING").toLowerCase();
  if (!value) return true;
  return !["0", "false", "no", "off"].includes(value);
}

function requireConfig(provider: ChatProvider = "liquid"): ChatConfig {
  const config = chatConfig(provider);
  if (!config) {
    throw new LiquidError(
      provider === "mistral"
        ? "MISTRAL_API_KEY is not configured."
        : "LIQUID_API_KEY is not configured.",
      503,
    );
  }
  return config;
}

function endpoint(config: LiquidConfig, path: string): string {
  return `${config.baseUrl}${path}`;
}

function requestHeaders(config: LiquidConfig, accept: string): Record<string, string> {
  return {
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json",
    Accept: accept,
    "Accept-Encoding": "identity",
    "Cache-Control": "no-cache",
  };
}

interface UpstreamFailure {
  message: string;
  code?: string;
}

async function readFailure(
  response: Response,
  label = "Liquid AI",
): Promise<UpstreamFailure> {
  const raw = await response.text().catch(() => "");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        errors?: { message?: unknown; code?: unknown }[];
        error?: { message?: unknown; code?: unknown } | string;
        message?: unknown;
      };
      const first = Array.isArray(parsed.errors) ? parsed.errors[0] : undefined;
      const nested =
        typeof parsed.error === "object" && parsed.error
          ? parsed.error.message
          : parsed.error;
      const message = [first?.message, nested, parsed.message].find(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      );
      const codeValue =
        first?.code ??
        (typeof parsed.error === "object" && parsed.error ? parsed.error.code : undefined);
      if (message) {
        return {
          message: message.slice(0, 300),
          ...(codeValue ? { code: String(codeValue) } : {}),
        };
      }
    } catch {
      // Not JSON; report the status below.
    }
  }
  return { message: `${label} returned ${response.status}.` };
}

function mentionsTools(message: string): boolean {
  return /\b(tool|tools|function|functions|tool_choice)\b/i.test(message);
}

export interface ChatToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}

export interface ChatDelta {
  reasoning: string;
  content: string;
  usage: unknown;
  finishReason: string | null;
  toolCalls: ChatToolCallDelta[];
}

const EMPTY_DELTA: ChatDelta = {
  reasoning: "",
  content: "",
  usage: null,
  finishReason: null,
  toolCalls: [],
};

function textValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  let text = "";
  for (const part of value) {
    if (typeof part === "string") {
      text += part;
    } else if (part && typeof part === "object") {
      const candidate = (part as Record<string, unknown>).text;
      if (typeof candidate === "string") text += candidate;
    }
  }
  return text;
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

function toolCallDeltas(value: unknown): ChatToolCallDelta[] {
  if (!Array.isArray(value)) return [];
  const calls: ChatToolCallDelta[] = [];
  value.forEach((entry, fallbackIndex) => {
    if (!entry || typeof entry !== "object") return;
    const record = entry as Record<string, unknown>;
    const fn =
      record.function && typeof record.function === "object"
        ? (record.function as Record<string, unknown>)
        : null;
    calls.push({
      index: typeof record.index === "number" ? record.index : fallbackIndex,
      id: typeof record.id === "string" && record.id ? record.id : undefined,
      name: typeof fn?.name === "string" && fn.name ? fn.name : undefined,
      arguments: argumentsText(fn?.arguments),
    });
  });
  return calls;
}

export function extractChatChunk(payload: unknown): ChatDelta {
  if (typeof payload === "string") return { ...EMPTY_DELTA, content: payload };
  if (!payload || typeof payload !== "object") return EMPTY_DELTA;
  const record = payload as Record<string, unknown>;

  if (!Array.isArray(record.choices)) return EMPTY_DELTA;

  const rawChoice = record.choices[0];
  const choice =
    rawChoice && typeof rawChoice === "object"
      ? (rawChoice as Record<string, unknown>)
      : null;
  const rawDelta = choice?.delta ?? choice?.message;
  const delta =
    rawDelta && typeof rawDelta === "object"
      ? (rawDelta as Record<string, unknown>)
      : null;
  return {
    reasoning:
      textValue(delta?.reasoning_content) ||
      textValue(delta?.reasoning) ||
      textValue(delta?.thinking),
    content: textValue(delta?.content),
    usage: record.usage ?? choice?.usage ?? null,
    finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
    toolCalls: toolCallDeltas(delta?.tool_calls),
  };
}

function dataFromSseBlock(block: string): string | null {
  const data: string[] = [];
  for (const rawLine of block.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;
    let value = line.slice(5);
    if (value.startsWith(" ")) value = value.slice(1);
    data.push(value);
  }
  return data.length > 0 ? data.join("\n") : null;
}

async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const normalize = (value: string) =>
    value.includes("\r") ? value.replace(/\r\n/g, "\n").replace(/\r/g, "\n") : value;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = normalize(buffer + decoder.decode(value, { stream: true }));
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = dataFromSseBlock(block);
        if (data !== null) yield data;
        boundary = buffer.indexOf("\n\n");
      }
    }
    buffer = normalize(buffer + decoder.decode());
    if (buffer.trim()) {
      const data = dataFromSseBlock(buffer);
      if (data !== null) yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

function parsePayload(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function streamError(payload: unknown, label = "Liquid AI"): string | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const errors = Array.isArray(record.errors) ? record.errors : [];
  if (!record.error && errors.length === 0 && record.success !== false) return null;
  const first = errors[0];
  const detail = record.error
    ? typeof record.error === "object"
      ? (record.error as Record<string, unknown>).message
      : record.error
    : first && typeof first === "object"
      ? (first as Record<string, unknown>).message
      : first;
  return typeof detail === "string" && detail.trim()
    ? detail
    : `${label} returned an error.`;
}

async function* parseStream(
  body: ReadableStream<Uint8Array>,
  contentType: string,
  label = "Liquid AI",
): AsyncGenerator<ChatDelta> {
  if (!contentType.includes("text/event-stream")) {
    const payload = await new Response(body).json().catch(() => null);
    if (!payload) {
      throw new LiquidError(`${label} returned an unexpected response.`, 502);
    }
    const error = streamError(payload, label);
    if (error) throw new LiquidError(error, 502);
    yield extractChatChunk(payload);
    return;
  }

  for await (const data of readSseData(body)) {
    if (data === "[DONE]") break;
    const payload = parsePayload(data);
    const error = streamError(payload, label);
    if (error) throw new LiquidError(error, 502);
    yield extractChatChunk(payload);
  }
}

export type ChatToolChoice =
  | "auto"
  | "required"
  | { type: "function"; function: { name: string } };

export type ChatReasoningEffort = "none" | "low" | "medium" | "high" | "max";

export interface ChatRequest {
  model: string;
  messages: unknown[];
  provider?: ChatProvider;
  tools?: unknown[];
  toolChoice?: ChatToolChoice;
  temperature?: number;
  topP?: number;
  topK?: number;
  repetitionPenalty?: number;
  maxTokens?: number;
  thinking?: boolean;
  /** Mistral-only passthrough: "none" answers instantly, "high" thinks first. */
  reasoningEffort?: ChatReasoningEffort;
  signal?: AbortSignal;
}

/**
 * Model families expose different reasoning-effort ladders. Mistral and
 * DeepSeek accept "none"; the hosted GLM flash models start at "low", so map
 * the "no extra reasoning" request to their cheapest supported level.
 */
function reasoningEffortFor(
  model: string,
  effort: ChatReasoningEffort | undefined,
): ChatReasoningEffort | undefined {
  if (!effort) return undefined;
  if (/deepseek/i.test(model)) {
    return effort === "medium" ? "high" : effort;
  }
  if (/glm|zai|mistral-large|magistral|mistral-medium/i.test(model)) {
    if (effort === "none") return "low";
    if (effort === "max") return "high";
    if (effort === "medium") return "high";
    return effort;
  }
  return effort;
}

function chatBody(
  request: ChatRequest,
  stream: boolean,
  options: { tools: boolean; thinking: boolean; provider: ChatProvider },
): Record<string, unknown> {
  const liquidOnly = options.provider === "liquid";
  const reasoningEffort = reasoningEffortFor(request.model, request.reasoningEffort);
  return {
    model: request.model,
    messages: request.messages,
    stream,
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    ...(request.topP !== undefined ? { top_p: request.topP } : {}),
    ...(liquidOnly && request.topK !== undefined ? { top_k: request.topK } : {}),
    ...(liquidOnly && request.repetitionPenalty !== undefined
      ? { repetition_penalty: request.repetitionPenalty }
      : {}),
    ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
    ...(liquidOnly && options.thinking && request.thinking !== undefined
      ? { chat_template_kwargs: { enable_thinking: request.thinking } }
      : {}),
    ...(options.tools && request.tools?.length
      ? { tools: request.tools, tool_choice: request.toolChoice ?? "auto" }
      : {}),
    ...(!liquidOnly && stream ? { stream_options: { include_usage: true } } : {}),
    ...(!liquidOnly && reasoningEffort
      ? { reasoning_effort: reasoningEffort }
      : {}),
  };
}

async function chatRequest(
  config: LiquidConfig,
  request: ChatRequest,
  stream: boolean,
  options: { tools: boolean; thinking: boolean; provider: ChatProvider },
): Promise<Response> {
  return fetch(endpoint(config, "/openai/v1/chat/completions"), {
    method: "POST",
    headers: requestHeaders(config, stream ? "text/event-stream" : "application/json"),
    body: JSON.stringify(chatBody(request, stream, options)),
    signal: request.signal,
  });
}

export async function* streamChat(request: ChatRequest): AsyncGenerator<ChatDelta> {
  const provider = request.provider ?? "liquid";
  const config = requireConfig(provider);
  let useTools = Boolean(request.tools?.length);
  let useThinking = true;
  let response = await chatRequest(config, request, true, {
    tools: useTools,
    thinking: useThinking,
    provider,
  });

  if (!response.ok) {
    let failure = await readFailure(response, config.label);

    if (
      useThinking &&
      request.thinking !== undefined &&
      (response.status === 400 || response.status === 422)
    ) {
      useThinking = false;
      console.warn("[rocko] model rejected the thinking flag; retrying this request without it");
      response = await chatRequest(config, request, true, {
        tools: useTools,
        thinking: useThinking,
        provider,
      });
      if (response.ok && response.body) {
        yield* parseStream(
          response.body,
          response.headers.get("content-type") ?? "",
          config.label,
        );
        return;
      }
      failure = await readFailure(response, config.label);
    }

    if (
      request.reasoningEffort &&
      request.reasoningEffort !== "none" &&
      (response.status === 400 || response.status === 422)
    ) {
      console.warn("[rocko] model rejected reasoning_effort; retrying without it");
      request = { ...request, reasoningEffort: undefined };
      response = await chatRequest(config, request, true, {
        tools: useTools,
        thinking: useThinking,
        provider,
      });
      if (response.ok && response.body) {
        yield* parseStream(
          response.body,
          response.headers.get("content-type") ?? "",
          config.label,
        );
        return;
      }
      failure = await readFailure(response, config.label);
    }

    if (
      useTools &&
      request.toolChoice &&
      request.toolChoice !== "auto" &&
      (response.status === 400 || response.status === 422)
    ) {
      response = await chatRequest(
        config,
        { ...request, toolChoice: "auto" },
        true,
        { tools: true, thinking: useThinking, provider },
      );
      if (response.ok && response.body) {
        yield* parseStream(
          response.body,
          response.headers.get("content-type") ?? "",
          config.label,
        );
        return;
      }
      failure = await readFailure(response, config.label);
    }

    if (
      useTools &&
      (mentionsTools(failure.message) || response.status === 400 || response.status === 422)
    ) {
      useTools = false;
      console.warn("[rocko] model rejected tools; retrying this request without them");
      response = await chatRequest(config, request, true, {
        tools: useTools,
        thinking: useThinking,
        provider,
      });
      if (response.ok && response.body) {
        yield* parseStream(
          response.body,
          response.headers.get("content-type") ?? "",
          config.label,
        );
        return;
      }
      failure = await readFailure(response, config.label);
    }

    throw new LiquidError(failure.message, response.status, failure.code);
  }

  if (!response.body) {
    throw new LiquidError(`${config.label} returned no response body.`, 502);
  }
  yield* parseStream(
    response.body,
    response.headers.get("content-type") ?? "",
    config.label,
  );
}

async function collectStream(
  body: ReadableStream<Uint8Array>,
  label = "Liquid AI",
): Promise<ChatResult> {
  let content = "";
  let reasoning = "";
  let usage: unknown = null;
  let finishReason: string | null = null;
  const toolCalls = new Map<number, ChatToolCallDelta>();

  for await (const chunk of parseStream(body, "text/event-stream", label)) {
    content += chunk.content;
    reasoning += chunk.reasoning;
    if (chunk.usage) usage = chunk.usage;
    if (chunk.finishReason) finishReason = chunk.finishReason;
    for (const call of chunk.toolCalls) {
      const current = toolCalls.get(call.index) ?? { index: call.index, arguments: "" };
      if (call.id) current.id = call.id;
      if (call.name) current.name = call.name;
      if (call.arguments) current.arguments = (current.arguments ?? "") + call.arguments;
      toolCalls.set(call.index, current);
    }
  }

  return {
    content,
    reasoning,
    usage,
    finishReason,
    toolCalls: [...toolCalls.values()],
  };
}

export interface ChatResult {
  content: string;
  reasoning: string;
  usage: unknown;
  finishReason: string | null;
  toolCalls: ChatToolCallDelta[];
}

export async function completeChat(request: ChatRequest): Promise<ChatResult> {
  const provider = request.provider ?? "liquid";
  const config = requireConfig(provider);
  let useThinking = true;
  let useTools = Boolean(request.tools?.length);
  let response = await chatRequest(config, request, false, {
    tools: useTools,
    thinking: useThinking,
    provider,
  });

  if (!response.ok) {
    let failure = await readFailure(response, config.label);
    if (
      useThinking &&
      request.thinking !== undefined &&
      (response.status === 400 || response.status === 422)
    ) {
      useThinking = false;
      console.warn("[rocko] model rejected the thinking flag; retrying this request without it");
      response = await chatRequest(config, request, false, {
        tools: useTools,
        thinking: useThinking,
        provider,
      });
      if (response.ok) {
        return readChatResult(response, config.label);
      }
      failure = await readFailure(response, config.label);
    }

    if (
      request.reasoningEffort &&
      request.reasoningEffort !== "none" &&
      (response.status === 400 || response.status === 422)
    ) {
      console.warn("[rocko] model rejected reasoning_effort; retrying without it");
      request = { ...request, reasoningEffort: undefined };
      response = await chatRequest(config, request, false, {
        tools: useTools,
        thinking: useThinking,
        provider,
      });
      if (response.ok) return readChatResult(response, config.label);
      failure = await readFailure(response, config.label);
    }

    if (
      useTools &&
      request.toolChoice &&
      request.toolChoice !== "auto" &&
      (response.status === 400 || response.status === 422)
    ) {
      response = await chatRequest(
        config,
        { ...request, toolChoice: "auto" },
        false,
        { tools: true, thinking: useThinking, provider },
      );
      if (response.ok) return readChatResult(response, config.label);
      failure = await readFailure(response, config.label);
    }

    if (
      useTools &&
      (mentionsTools(failure.message) ||
        response.status === 400 ||
        response.status === 422)
    ) {
      useTools = false;
      console.warn("[rocko] model rejected tools; retrying this request without them");
      response = await chatRequest(config, request, false, {
        tools: useTools,
        thinking: useThinking,
        provider,
      });
      if (response.ok) return readChatResult(response, config.label);
      failure = await readFailure(response, config.label);
    }

    throw new LiquidError(failure.message, response.status, failure.code);
  }

  return readChatResult(response, config.label);
}

async function readChatResult(
  response: Response,
  label = "Liquid AI",
): Promise<ChatResult> {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream") && response.body) {
    return collectStream(response.body, label);
  }

  const payload = await response.json().catch(() => null);
  const bodyPayload =
    payload && typeof payload === "object" && "result" in payload
      ? (payload as Record<string, unknown>).result
      : payload;
  const error = streamError(bodyPayload, label);
  if (error) throw new LiquidError(error, 502);
  const result = extractChatChunk(bodyPayload);
  const toolCalls = new Map<number, ChatToolCallDelta>();
  for (const call of result.toolCalls) {
    const current = toolCalls.get(call.index) ?? { index: call.index, arguments: "" };
    if (call.id) current.id = call.id;
    if (call.name) current.name = call.name;
    if (call.arguments) current.arguments = (current.arguments ?? "") + call.arguments;
    toolCalls.set(call.index, current);
  }

  return {
    content: result.content,
    reasoning: result.reasoning,
    usage: result.usage,
    finishReason: result.finishReason,
    toolCalls: [...toolCalls.values()],
  };
}

export interface DecisionResult {
  answers: Record<string, unknown>;
  usage: unknown;
  model: string;
  latencyMs: number;
}

export function extractDecisionAnswers(
  payload: unknown,
): { answers: Record<string, unknown>; usage: unknown } | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const body =
    record.result && typeof record.result === "object"
      ? (record.result as Record<string, unknown>)
      : record;
  const answers = body.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return null;
  return { answers: answers as Record<string, unknown>, usage: body.usage ?? null };
}

function normalizeQuestions(questions: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [id, raw] of Object.entries(questions)) {
    if (!raw || typeof raw !== "object") {
      normalized[id] = raw;
      continue;
    }
    const question = raw as Record<string, unknown>;
    if (question.type !== "noul" || !question.criteria || typeof question.criteria !== "object") {
      normalized[id] = question;
      continue;
    }
    const criteria = question.criteria as Record<string, unknown>;
    const words = [
      typeof question.instructions === "string" ? question.instructions : "",
      typeof criteria.true === "string" ? `True when: ${criteria.true}` : "",
      typeof criteria.false === "string" ? `False when: ${criteria.false}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    normalized[id] = { ...question, instructions: words, criteria: undefined };
  }
  return normalized;
}

export async function runDecision(input: {
  state: unknown;
  questions: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  images?: unknown[];
  media?: unknown[];
}): Promise<DecisionResult | null> {
  const config = liquidConfig();
  if (!config) return null;

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (input.signal?.aborted) controller.abort();
  input.signal?.addEventListener("abort", abort, { once: true });
  const timer = input.timeoutMs
    ? setTimeout(() => controller.abort(), input.timeoutMs)
    : null;
  timer?.unref?.();

  const startedAt = Date.now();
  const primary = decisionModel();
  const fallback = decisionFallbackModel();
  const models = fallback ? [primary, fallback] : [primary];

  try {
    for (let index = 0; index < models.length; index += 1) {
      if (controller.signal.aborted) return null;
      const model = models[index];
      const response = await fetch(endpoint(config, "/decisions/v1/systemone"), {
        method: "POST",
        headers: requestHeaders(config, "application/json"),
        body: JSON.stringify({
          model,
          state: input.state,
          questions: normalizeQuestions(input.questions),
          ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
          ...(input.media && input.media.length > 0 ? { media: input.media } : {}),
        }),
        signal: controller.signal,
      }).catch(() => null);
      if (!response) return null;
      if (!response.ok) {
        const canFallback =
          index < models.length - 1 &&
          (response.status === 404 || response.status === 422);
        if (canFallback) continue;
        return null;
      }
      const payload = await response.json().catch(() => null);
      const result = extractDecisionAnswers(payload);
      if (!result) return null;
      return {
        ...result,
        model,
        latencyMs: Date.now() - startedAt,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
  }
}
