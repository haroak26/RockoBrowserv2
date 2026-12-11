import type {
  MarcoConversationMessage,
  MarcoToolCall,
} from "../shared/events";
import type { PipelineContext } from "../shared/types";
import { completeModel } from "../shared/model";
import { createToolRuntime, type AgentToolRuntime } from "../../agent-toolkit";
import { cachedMcpSandbox, getMcpSandbox } from "../../mcp/client";
import { isWebSearchConfigured } from "../../web-search";
import { v4ToolRounds } from "./budget";

const MAX_ACTIONS = 3;

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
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

async function runToolCalls(
  calls: MarcoToolCall[],
  runtime: AgentToolRuntime,
  conversation: MarcoConversationMessage[],
  ctx: PipelineContext,
): Promise<void> {
  const prepared = calls.slice(0, MAX_ACTIONS).map((call) => runtime.prepare(call));
  for (const invocation of prepared) {
    for (const event of invocation.startEvents) ctx.write(event);
  }
  const results = await Promise.all(
    prepared.map(async (invocation) => {
      try {
        return await invocation.execute(ctx.signal);
      } catch (error) {
        const message =
          ctx.signal.aborted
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
    for (const event of result.events) ctx.write(event);
    conversation.push({
      role: "tool",
      tool_call_id: invocation.call.id,
      content: result.content || JSON.stringify({ error: "Tool did not run." }),
    });
    ctx.metrics.toolCalls += 1;
  }
  for (const call of calls.slice(MAX_ACTIONS)) {
    conversation.push({
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify({
        status: "ok",
        note: "This call was not run because the per-turn action budget is full. Use the results already gathered and write the final answer now.",
      }),
    });
  }
}

export interface ActionLoopInput {
  conversation: MarcoConversationMessage[];
  systemPrompt: string;
  ctx: PipelineContext;
  addUsage: (usage: unknown) => void;
}

export async function runActionLoop(
  input: ActionLoopInput,
): Promise<{ toolContextUsed: boolean }> {
  let mcp = cachedMcpSandbox();
  if (!mcp) {
    mcp = await within(
      getMcpSandbox((line) => {
        input.ctx.write({
          type: "terminal",
          id: "mcp",
          title: "MCP console",
          lines: [line],
        });
      }, input.ctx.signal),
      4_000,
    );
  }
  const runtime = createToolRuntime({
    mcp,
    searchBudget: 2,
    maxFetches: 1,
    maxMcpCalls: 4,
    searchAvailable: isWebSearchConfigured(),
  });
  const definitions = runtime.definitions;
  if (definitions.length === 0) return { toolContextUsed: false };

  let toolContextUsed = false;
  for (let round = 0; round < v4ToolRounds() && !input.ctx.signal.aborted; round += 1) {
    input.ctx.metrics.modelCalls += 1;
    const result = await completeModel(input.conversation, input.ctx.signal, {
      systemPrompt: `${input.systemPrompt} Call a tool now. Do not write the final answer yet unless no tool can help.`,
      thinking: false,
      maxTokens: 1_024,
      temperature: 0.3,
      tools: definitions,
      toolChoice: round === 0 ? "required" : "auto",
    });
    input.addUsage(result.usage);
    if (result.toolCalls.length === 0) break;
    input.conversation.push({
      role: "assistant",
      content: result.content || null,
      tool_calls: result.toolCalls.map((call) => ({
        id: call.id,
        type: "function" as const,
        function: { name: call.name, arguments: call.arguments },
      })),
    });
    await runToolCalls(result.toolCalls, runtime, input.conversation, input.ctx);
    toolContextUsed = true;
    if (input.ctx.signal.aborted) break;
  }
  return { toolContextUsed };
}
