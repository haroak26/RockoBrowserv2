import { randomUUID } from "node:crypto";
import {
  codeModels,
  codeOpencodeApiKey,
  codeOpencodeBaseUrl,
  normalizeCodeModelId,
} from "./config";

export class CodeLlmError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "CodeLlmError";
    this.status = status;
  }
}

interface ChatBody {
  model?: unknown;
  messages?: unknown;
  stream?: unknown;
  reasoning_effort?: unknown;
  stream_options?: unknown;
  [key: string]: unknown;
}

export interface CodeChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CodeChatRequest {
  model: string;
  messages: CodeChatMessage[];
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: string;
  signal?: AbortSignal;
  sessionId?: string;
}

export function normalizeCodeChatBody(body: ChatBody): ChatBody {
  const rawModel = typeof body.model === "string" ? body.model.trim() : "";
  if (!rawModel) throw new CodeLlmError("A model is required.", 400);
  const model = normalizeCodeModelId(rawModel.replace(/^rocko\//, ""));
  if (!codeModels().includes(model)) {
    throw new CodeLlmError(`Model ${model} is not enabled for Rocko Code.`, 400);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new CodeLlmError("Messages are required.", 400);
  }
  const next: ChatBody = { ...body, model };
  if (next.reasoning_effort === "medium") next.reasoning_effort = "high";
  if (next.stream === true) {
    next.stream_options = {
      ...(next.stream_options && typeof next.stream_options === "object"
        ? (next.stream_options as Record<string, unknown>)
        : {}),
      include_usage: true,
    };
  }
  return next;
}

function sessionFor(sessionId?: string): string {
  return sessionId?.trim() || `rocko-${randomUUID()}`;
}

export async function forwardOpencodeChat(
  body: ChatBody,
  signal: AbortSignal,
  sessionId?: string,
): Promise<Response> {
  const apiKey = codeOpencodeApiKey();
  if (!apiKey) {
    throw new CodeLlmError("Rocko Code needs OPENCODE_API_KEY.", 503);
  }
  const normalized = normalizeCodeChatBody(body);
  let upstream: Response;
  try {
    upstream = await fetch(`${codeOpencodeBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: normalized.stream ? "text/event-stream" : "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-cache",
        "User-Agent": "opencode/1.19.6",
        "x-opencode-session": sessionFor(sessionId),
      },
      body: JSON.stringify(normalized),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new CodeLlmError("The OpenCode API is unreachable.", 502);
  }
  return upstream;
}

export async function completeOpencodeChat(
  request: CodeChatRequest,
): Promise<{ content: string }> {
  const body: ChatBody = {
    model: request.model,
    messages: request.messages,
    stream: false,
    ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    ...(request.reasoningEffort ? { reasoning_effort: request.reasoningEffort } : {}),
  };
  const signal = request.signal ?? new AbortController().signal;
  const response = await forwardOpencodeChat(body, signal, request.sessionId);
  if (!response.ok) {
    const raw = await response.text().catch(() => "");
    let detail = raw.slice(0, 500);
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: unknown } | string; message?: unknown };
      if (typeof parsed.error === "string") detail = parsed.error;
      else if (typeof parsed.error?.message === "string") detail = parsed.error.message;
      else if (typeof parsed.message === "string") detail = parsed.message;
    } catch {
      // Keep the raw body.
    }
    throw new CodeLlmError(
      `OpenCode returned ${response.status}${detail ? `: ${detail}` : "."}`,
      response.status,
    );
  }
  const data = (await response.json()) as {
    choices?: { message?: { content?: unknown } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new CodeLlmError("OpenCode returned an empty completion.", 502);
  }
  return { content };
}

export function codeModelsPayload(): { object: "list"; data: { id: string; object: "model"; owned_by: string }[] } {
  return {
    object: "list",
    data: codeModels().map((id) => ({ id, object: "model" as const, owned_by: "opencode" })),
  };
}
