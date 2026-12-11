import type { AgentDeliverable } from "@shared/rocko";
import type {
  AgentToolEvent,
  AgentToolRuntime,
} from "../../agent-toolkit";
import {
  streamMarcoEvents,
  type MarcoConversationMessage,
  type MarcoStreamEvent,
  type MarcoToolCall,
  type MarcoToolCallPayload,
} from "./marco";
import type { InteractionMode } from "../shared/intent";
import {
  assessTurnContinuation,
  type AgentStepSummary,
  type PromptHistoryMessage,
} from "./utility-protocol";
import type { ChatToolChoice } from "../../liquid";

export const MAX_AGENT_STEPS = 6;
const MAX_TOOL_NUDGES = 1;
const MAX_EXTRA_TURNS = 4;

const FINAL_NUDGE =
  "Write the final answer now using the conversation and tool results above. Do not call tools. Put the answer in the response content, not only in reasoning.";
const CONTINUE_NUDGE =
  "The request is not finished yet. Continue working: use the available tools for any missing facts, verification, reads or actions, then deliver the completed result. Do not stop at a plan or a progress note.";
const requiredToolNudge = (name: string) =>
  `This request depends on live or external information. Call ${name} now, read the result, then answer. Do not answer from memory and do not tell the user you cannot use the tool.`;

export type AgentLoopEvent = MarcoStreamEvent | AgentToolEvent;

export interface AgentStreamOptions {
  mode?: InteractionMode;
  userName?: string;
  thinking?: boolean;
  adaptiveUi?: boolean;
  routeHint?: string;
  deliverable?: AgentDeliverable;
}

export interface AgentLoopOptions {
  conversation: MarcoConversationMessage[];
  signal: AbortSignal;
  runtime: AgentToolRuntime;
  streamOptions: AgentStreamOptions;
  firstToolChoice?: ChatToolChoice;
  requiredToolName?: string;
  requiredToolCall?: () => MarcoToolCall | null;
  maxSteps?: number;
  stream?: typeof streamMarcoEvents;
  continueDecision?: typeof assessTurnContinuation;
  request?: {
    message: string;
    history: PromptHistoryMessage[];
  };
}

export function agentMaxSteps(): number {
  const parsed = Number.parseInt((process.env.ROCKO_MAX_STEPS ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 12
    ? parsed
    : MAX_AGENT_STEPS;
}

function toolCallPayload(call: MarcoToolCall): MarcoToolCallPayload {
  return {
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: call.arguments },
  };
}

function fallbackAnswer(usedTool: boolean): string {
  return usedTool
    ? "I gathered the results but couldn't finish the answer. Ask me to continue and I'll complete it."
    : "I couldn't finish that answer. Please try rephrasing or ask again.";
}

export async function* runAgentLoop(
  options: AgentLoopOptions,
): AsyncGenerator<AgentLoopEvent> {
  const stream = options.stream ?? streamMarcoEvents;
  const decide = options.continueDecision ?? assessTurnContinuation;
  const conversation = [...options.conversation];
  const maxSteps = Math.max(1, options.maxSteps ?? agentMaxSteps());
  const maxTurns = maxSteps + MAX_EXTRA_TURNS;
  const stepLog: AgentStepSummary[] = [];
  let steps = 0;
  let turns = 0;
  let answered = false;
  let usedTool = false;
  let forceFinal = false;
  let toolNudges = 0;
  let continuationNudges = 0;

  async function* executeCalls(
    calls: MarcoToolCall[],
    content: string | null,
  ): AsyncGenerator<AgentLoopEvent> {
    conversation.push({
      role: "assistant",
      content,
      tool_calls: calls.map(toolCallPayload),
    });

    const prepared = calls.map((call) => options.runtime.prepare(call));
    for (const invocation of prepared) {
      for (const event of invocation.startEvents) yield event;
    }

    const results = await Promise.all(
      prepared.map(async (invocation) => {
        try {
          return await invocation.execute(options.signal);
        } catch (error) {
          const message = options.signal.aborted
            ? "Tool call cancelled."
            : error instanceof Error && error.message.trim()
              ? error.message.slice(0, 300)
              : "Tool call failed.";
          return { content: JSON.stringify({ error: message }), events: [] };
        }
      }),
    );

    for (let index = 0; index < prepared.length; index += 1) {
      const invocation = prepared[index];
      const result = results[index];
      for (const event of result.events) yield event;
      conversation.push({
        role: "tool",
        tool_call_id: invocation.call.id,
        content: result.content || JSON.stringify({ error: "Tool did not run." }),
      });
      stepLog.push({
        tool: invocation.toolName,
        label: invocation.label,
        content: result.content.slice(0, 3000),
      });
    }

    steps += 1;
    if (steps >= maxSteps) forceFinal = true;
  }

  while (turns < maxTurns) {
    turns += 1;
    const allowTools =
      options.runtime.definitions.length > 0 && !forceFinal && steps < maxSteps;
    const calls: MarcoToolCall[] = [];
    let turnContent = "";

    const events = stream(conversation, options.signal, {
      ...options.streamOptions,
      tools: allowTools,
      toolDefinitions: options.runtime.definitions,
      toolChoice: turns === 1 ? options.firstToolChoice : undefined,
      finalAnswer: !allowTools,
      thinking:
        allowTools && !(options.requiredToolName && !usedTool)
          ? options.streamOptions.thinking
          : false,
    });

    for await (const event of events) {
      if (event.type === "tool_call") {
        calls.push(event.call);
        continue;
      }
      if (event.type === "content") turnContent += event.delta;
      yield event;
    }

    if (options.signal.aborted) return;

    if (calls.length > 0 && allowTools) {
      usedTool = true;
      for await (const event of executeCalls(calls, turnContent || null)) yield event;
      continue;
    }

    if (calls.length > 0) {
      conversation.push({ role: "assistant", content: turnContent || null });
      conversation.push({ role: "user", content: FINAL_NUDGE });
      forceFinal = true;
      continue;
    }

    const hasContent = turnContent.trim().length > 0;

    if (!usedTool && options.requiredToolName && steps < maxSteps) {
      if (toolNudges < MAX_TOOL_NUDGES) {
        toolNudges += 1;
        if (hasContent) conversation.push({ role: "assistant", content: turnContent });
        conversation.push({
          role: "user",
          content: requiredToolNudge(options.requiredToolName),
        });
        continue;
      }
      const fallbackCall = options.requiredToolCall?.() ?? null;
      if (fallbackCall && fallbackCall.name === options.requiredToolName) {
        usedTool = true;
        for await (const event of executeCalls([fallbackCall], turnContent || null)) {
          yield event;
        }
        continue;
      }
    }

    if (hasContent) {
      answered = true;
      if (!usedTool || steps >= maxSteps || !options.request) break;

      const decision = await decide(
        {
          message: options.request.message,
          history: options.request.history,
          steps: stepLog.slice(-8),
          draft: turnContent,
        },
        options.signal,
      ).catch(() => ({ needed: false, usage: null, latencyMs: 0 }));

      if (decision.usage) yield { type: "usage", usage: decision.usage };
      if (options.signal.aborted) return;
      if (!decision.needed) break;

      continuationNudges += 1;
      if (continuationNudges > 2) break;

      answered = false;
      conversation.push({ role: "assistant", content: turnContent });
      conversation.push({ role: "user", content: CONTINUE_NUDGE });
      continue;
    }

    if (usedTool && !forceFinal) {
      forceFinal = true;
      conversation.push({ role: "user", content: FINAL_NUDGE });
      continue;
    }

    break;
  }

  if (answered || options.signal.aborted) return;

  conversation.push({ role: "user", content: FINAL_NUDGE });
  let rescued = "";
  try {
    for await (const event of stream(conversation, options.signal, {
      ...options.streamOptions,
      tools: false,
      finalAnswer: true,
      thinking: false,
      toolChoice: undefined,
    })) {
      if (event.type === "tool_call") continue;
      if (event.type === "content") rescued += event.delta;
      yield event;
    }
  } catch (error) {
    if (options.signal.aborted) return;
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[rocko] final answer failed: ${detail}`);
  }

  if (!rescued.trim()) {
    yield { type: "content", delta: fallbackAnswer(usedTool) };
  }
}
