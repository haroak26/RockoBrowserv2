import type { ChatMessage, ModelClient } from "../models/client";
import { collect } from "../models/client";
import { fitMessages } from "../context/truncation";
import { directPrompt } from "../prompts/index";

const QUICK_RULES =
  "This is a quick answer turn. No tools are available. The final user message is the request you must answer; earlier messages are background only. Answer that request completely and directly, and never repeat or paraphrase an earlier assistant answer. Do not describe a plan, steps or anything you are about to do. Never mention tools or internal phases. You cannot see the user's connected apps or account data in this turn. If a request depends on them, offer to check it in a follow-up; never claim an account or connector is disconnected or that the user lacks access. When the user asks for a story, script, essay, email or other creative piece, write the finished piece in full. If the context lists attachments, never claim the image or file is absent; use the attachment notes and treat filenames as hints only.";

const QUICK_CONTEXT_TOKENS = 16_000;
const QUICK_HISTORY_MESSAGES = 6;

export interface QuickWriterInput {
  client: ModelClient;
  fallbackClient?: ModelClient | null;
  history: { role: "user" | "assistant"; content: string }[];
  latest: string;
  context?: string;
  signal: AbortSignal;
  maxTokens?: number;
  onDelta: (delta: string) => Promise<void>;
}

export interface QuickWriterResult {
  text: string;
  usage: Record<string, number> | null;
  model: string;
  started: boolean;
}

function quickMessages(input: QuickWriterInput): ChatMessage[] {
  const history = input.history
    .slice(-QUICK_HISTORY_MESSAGES)
    .map((message) => ({
      role: message.role,
      content: message.content.slice(0, message.role === "assistant" ? 4_000 : 8_000),
    }));
  return fitMessages(
    [
      {
        role: "system",
        content: `${directPrompt(input.context ?? "")}\n\n${QUICK_RULES}`,
      },
      ...history,
      { role: "user", content: input.latest },
    ],
    QUICK_CONTEXT_TOKENS,
    { keepLast: QUICK_HISTORY_MESSAGES + 2 },
  );
}

/** Stream a self-contained answer without a planner, tools or connectors. */
export async function streamQuickAnswer(
  input: QuickWriterInput,
): Promise<QuickWriterResult> {
  let text = "";
  let started = false;
  const run = async (client: ModelClient) =>
    collect(
      client.stream(quickMessages(input), null, {
        temperature: 0.7,
        maxTokens: input.maxTokens ?? 8_000,
        reasoningEffort: "none",
        signal: input.signal,
      }),
      {
        onText: async (delta) => {
          started = true;
          text += delta;
          await input.onDelta(delta);
        },
      },
    );

  let message;
  try {
    message = await run(input.client);
  } catch (error) {
    const fallback = input.fallbackClient;
    if (fallback && fallback.model !== input.client.model && !started) {
      message = await run(fallback);
    } else {
      throw error;
    }
  }
  return {
    text: (message.content || text).trim(),
    usage: message.usage,
    model: input.client.model,
    started,
  };
}
