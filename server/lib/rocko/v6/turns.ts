import type {
  MarcoConversationMessage,
  MarcoToolCall,
} from "../shared/events";
import type {
  ChatTurnInput,
  PipelineContext,
} from "../shared/types";
import { completeModel, streamModel } from "../shared/model";
import {
  v6ActionsPerRound,
  v6ToolRounds,
} from "./budget";
import { buildTurnSystemPrompt, turnMaxTokens } from "./prompts";
import { buildV6Tools, type V6ToolSet } from "./tools";
import type { V6Evidence, V6Plan, V6TurnResult } from "./types";
import { addUsage, sleep } from "./utils";

async function executeToolCalls(
  calls: MarcoToolCall[],
  tools: V6ToolSet,
  conversation: MarcoConversationMessage[],
  ctx: PipelineContext,
): Promise<void> {
  const limit = v6ActionsPerRound();
  const prepared = calls.slice(0, limit).map((call) => tools.prepare(call));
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
    ctx.metrics.toolCalls += 1;
    conversation.push({
      role: "tool",
      tool_call_id: invocation.call.id,
      content: result.content || JSON.stringify({ error: "Tool did not run." }),
    });
  }
  for (const call of calls.slice(limit)) {
    conversation.push({
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify({
        status: "ok",
        note: "This call was not run because the per-turn action budget is full. Use the results already gathered and write the finished answer now.",
      }),
    });
  }
}

function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export interface RunTurnInput {
  plan: V6Plan;
  evidence: V6Evidence;
  input: ChatTurnInput;
  conversation: MarcoConversationMessage[];
  ctx: PipelineContext;
  turnIndex: number;
  directive: string;
  toolsMode: "none" | "research" | "action";
  forceTool?: boolean;
  corrections?: string;
}

export async function runTurn(input: RunTurnInput): Promise<V6TurnResult> {
  const { ctx, plan } = input;
  const activityId = `turn_${input.turnIndex}_draft`;
  const label =
    input.turnIndex > 1 ? "Revising the answer" : plan.format === "code" ? "Writing the code" : "Drafting the answer";
  ctx.write({
    type: "activity",
    id: activityId,
    kind: "draft",
    label,
    status: "running",
    turn: input.turnIndex,
    detail: "Writing",
  });
  const startedAt = Date.now();
  const tools =
    input.toolsMode === "none"
      ? null
      : await buildV6Tools({ ctx, mode: input.toolsMode });

  const systemPrompt = buildTurnSystemPrompt({
    plan,
    evidence: input.evidence,
    userName: input.input.userName,
    corrections: input.corrections,
    turnIndex: input.turnIndex,
    toolsEnabled: Boolean(tools?.definitions.length),
    directive: input.directive,
  });

  const conversation = [...input.conversation];
  let toolUsed = false;
  let draft = "";
  let finishReason: string | null = null;
  let lastContent = "";
  let lastDetailAt = 0;
  const rounds = tools ? v6ToolRounds() : 1;

  for (let round = 0; round < rounds; round += 1) {
    if (ctx.signal.aborted) break;
    ctx.metrics.modelCalls += 1;
    lastContent = "";
    const toolCalls: MarcoToolCall[] = [];
    const stream = streamModel(conversation, ctx.signal, {
      systemPrompt:
        round > 0
          ? `${systemPrompt} Use the tool results above. Write the complete finished answer now, without calling more tools unless a key fact is still missing.`
          : systemPrompt,
      thinking: plan.thinking,
      maxTokens: turnMaxTokens(plan),
      temperature:
        input.turnIndex > 1
          ? 0.35
          : plan.lane === "research"
            ? 0.35
            : plan.format === "code"
              ? 0.3
              : 0.6,
      tools: tools?.definitions.length ? tools.definitions : undefined,
      toolChoice:
        round === 0 && input.forceTool && tools && tools.definitions.length > 0
          ? "required"
          : "auto",
    });

    for await (const event of stream) {
      if (event.type === "usage") {
        addUsage(ctx, event.usage);
        continue;
      }
      if (event.type === "content") {
        lastContent += event.delta;
        const now = Date.now();
        if (now - lastDetailAt > 450) {
          lastDetailAt = now;
          ctx.write({
            type: "activity",
            id: activityId,
            kind: "draft",
            label,
            status: "running",
            turn: input.turnIndex,
            detail: `${wordCount(lastContent).toLocaleString("en-US")} words`,
          });
        }
      }
      if (event.type === "tool_call") {
        toolCalls.push(event.call);
      }
    }

    if (toolCalls.length === 0) {
      draft = lastContent.trim();
      break;
    }

    toolUsed = true;
    ctx.write({
      type: "activity",
      id: activityId,
      kind: "draft",
      label,
      status: "running",
      turn: input.turnIndex,
      detail: "Using the results to finish the answer",
    });
    conversation.push({
      role: "assistant",
      content: lastContent.trim() || null,
      tool_calls: toolCalls.map((call) => ({
        id: call.id,
        type: "function" as const,
        function: { name: call.name, arguments: call.arguments },
      })),
    });
    if (tools) await executeToolCalls(toolCalls, tools, conversation, ctx);
    if (ctx.signal.aborted) break;
  }

  if (!draft.trim() && !ctx.signal.aborted) {
    ctx.metrics.modelCalls += 1;
    ctx.metrics.retries += 1;
    const rescue = await completeModel(conversation, ctx.signal, {
      systemPrompt: `${systemPrompt} The previous attempt returned no usable answer. Write the complete finished answer now in the response content. Do not return notes, reasoning only or an empty response.`,
      thinking: false,
      maxTokens: turnMaxTokens(plan),
      temperature: 0.3,
    });
    addUsage(ctx, rescue.usage);
    finishReason = rescue.finishReason ?? finishReason;
    draft = rescue.content.trim();
    if (!draft.trim()) {
      ctx.metrics.fallbackReasons.push("empty-answer");
    }
  }

  ctx.write({
    type: "activity",
    id: activityId,
    kind: "draft",
    label: draft.trim()
      ? input.turnIndex > 1
        ? "Revised the answer"
        : "Drafted the answer"
      : "No draft yet",
    status: draft.trim() ? "done" : "error",
    turn: input.turnIndex,
    detail: draft.trim()
      ? `${wordCount(draft).toLocaleString("en-US")} words`
      : "Trying another pass",
    latencyMs: Date.now() - startedAt,
  });
  await sleep(0);

  return {
    index: input.turnIndex,
    move: plan.move,
    draft,
    toolUsed,
    finishReason,
  };
}
