import type { ModelEndpoint } from "../config";
import type {
  ChatMessage,
  ModelChunk,
  ModelClient,
  StreamOptions,
  ToolSpec,
} from "./client";

export type FakeRound =
  | { text?: string; reasoning?: string; toolCalls?: { name: string; arguments?: unknown }[] }
  | ((messages: ChatMessage[], tools?: ToolSpec[] | null) => {
      text?: string;
      reasoning?: string;
      toolCalls?: { name: string; arguments?: unknown }[];
    });

const ENDPOINT: ModelEndpoint = {
  provider: "ollama",
  model: "fake",
  baseUrl: "http://fake",
  apiKey: "fake",
};

/** Deterministic model used by replay and unit tests. */
export class FakeModelClient implements ModelClient {
  readonly endpoint = ENDPOINT;
  private index = 0;
  readonly seen: { messages: ChatMessage[]; tools: ToolSpec[] | null }[] = [];

  constructor(private readonly rounds: FakeRound[]) {}

  get model(): string {
    return this.endpoint.model;
  }

  async *stream(
    messages: ChatMessage[],
    tools?: ToolSpec[] | null,
    _options: StreamOptions = {},
  ): AsyncIterable<ModelChunk> {
    this.seen.push({ messages: [...messages], tools: tools ?? null });
    const round = this.rounds[Math.min(this.index, this.rounds.length - 1)];
    this.index += 1;
    const value =
      typeof round === "function" ? round(messages, tools) : (round ?? {});
    if (value.reasoning) {
      for (const piece of chunkText(value.reasoning)) {
        yield { kind: "reasoning", delta: piece };
      }
    }
    if (value.text) {
      for (const piece of chunkText(value.text)) {
        yield { kind: "text", delta: piece };
      }
    }
    for (const [index, call] of (value.toolCalls ?? []).entries()) {
      const args =
        typeof call.arguments === "string"
          ? call.arguments
          : JSON.stringify(call.arguments ?? {});
      yield {
        kind: "tool_call",
        index,
        id: `call_fake_${this.index}_${index}`,
        name: call.name,
        arguments: args,
      };
    }
    yield {
      kind: "usage",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    yield {
      kind: "done",
      finishReason: (value.toolCalls ?? []).length > 0 ? "tool_calls" : "stop",
    };
  }
}

function chunkText(value: string): string[] {
  const pieces: string[] = [];
  for (let index = 0; index < value.length; index += 24) {
    pieces.push(value.slice(index, index + 24));
  }
  return pieces;
}
