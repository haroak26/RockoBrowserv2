import { completeChat, streamChat, type ChatRequest } from "../../../liquid";
import type {
  TurnMessage,
  TurnModelClient,
  TurnModelRequest,
} from "./types";

function argumentsString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "{}";
  try {
    return JSON.stringify(value);
  } catch {
    return "{}";
  }
}

/**
 * Mistral validates every assistant tool-call in the history against the
 * OpenAI schema (`{ id, type, function: { name, arguments } }`). Anything
 * malformed is rejected before the model runs, so drop incomplete calls and
 * normalise the rest here rather than shipping a broken turn.
 */
function wireToolCalls(
  calls: TurnMessage["tool_calls"],
  nextId: () => string,
): { id: string; type: "function"; function: { name: string; arguments: string } }[] {
  const wired: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[] = [];
  for (const call of calls ?? []) {
    const name = typeof call?.name === "string" ? call.name.trim() : "";
    if (!name) continue;
    wired.push({
      id: call.id || nextId(),
      type: "function",
      function: { name, arguments: argumentsString(call.arguments) },
    });
  }
  return wired;
}

function wireMessages(messages: TurnMessage[]): unknown[] {
  const toolCallIds = new Set<string>();
  let generatedIds = 0;
  const nextId = () => `call_v11_${++generatedIds}`;
  return messages.map((message) => {
    if (message.role === "assistant" && message.tool_calls?.length) {
      const toolCalls = wireToolCalls(message.tool_calls, nextId);
      if (toolCalls.length > 0) {
        for (const call of toolCalls) toolCallIds.add(call.id);
        return {
          role: "assistant",
          content: message.content ?? "",
          tool_calls: toolCalls,
        };
      }
      return { role: "assistant", content: message.content ?? "" };
    }
    if (message.role === "tool") {
      if (!message.tool_call_id || !toolCallIds.has(message.tool_call_id)) {
        return { role: "user", content: message.content ?? "" };
      }
      return {
        role: "tool",
        tool_call_id: message.tool_call_id,
        content: message.content ?? "",
      };
    }
    return { role: message.role, content: message.content };
  });
}

function request(model: string, input: TurnModelRequest): ChatRequest {
  return {
    model,
    provider: "mistral",
    messages: wireMessages(input.messages),
    maxTokens: input.maxTokens,
    temperature: input.temperature,
    topP: 0.95,
    ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
    ...(input.tools && input.tools.length > 0
      ? { tools: input.tools, toolChoice: input.toolChoice ?? "auto" }
      : {}),
    signal: input.signal,
  };
}

/**
 * Native Mistral client. Mistral Small 4 speaks OpenAI-style function
 * calling, so the loop talks to it directly: no Anthropic translation
 * proxy, no Claude Code CLI, no localhost HTTP hop.
 */
export function createMistralModelClient(model: string): TurnModelClient {
  return {
    async *stream(input) {
      for await (const chunk of streamChat(request(model, input))) {
        yield {
          content: chunk.content || undefined,
          reasoning: chunk.reasoning || undefined,
          toolCalls: chunk.toolCalls.map((call) => ({
            index: call.index,
            id: call.id,
            name: call.name,
            arguments: call.arguments,
          })),
          finishReason: chunk.finishReason,
          usage: chunk.usage ?? undefined,
        };
      }
    },
    async complete(input) {
      const result = await completeChat(request(model, input));
      return {
        content: result.content,
        finishReason: result.finishReason,
        usage: result.usage,
      };
    },
  };
}
