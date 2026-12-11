import type {
  MarcoToolCall,
  MarcoToolDefinition,
} from "../shared/events";
import type { PipelineContext } from "../shared/types";
import { createToolRuntime } from "../../agent-toolkit";
import {
  cachedMcpSandbox,
  getMcpSandbox,
  type McpSandbox,
} from "../../mcp/client";
import { isWebSearchConfigured } from "../../web-search";
import { SKILL_SEARCH_TOOL } from "../shared/tools";
import { skillToolResult } from "../v2/skills/selector";
import {
  v6FetchBudget,
  v6McpConnectWaitMs,
  v6SearchBudget,
} from "./budget";
import { within } from "./utils";

type Runtime = ReturnType<typeof createToolRuntime>;
type PreparedToolCall = ReturnType<Runtime["prepare"]>;

export interface V6ToolSet {
  definitions: MarcoToolDefinition[];
  prepare(call: MarcoToolCall): PreparedToolCall;
  mcpConnected: boolean;
}

function skillQuery(call: MarcoToolCall): string {
  try {
    const parsed: unknown = JSON.parse(call.arguments);
    if (parsed && typeof parsed === "object") {
      const query = (parsed as Record<string, unknown>).query;
      if (typeof query === "string" && query.trim()) return query.trim().slice(0, 200);
    }
  } catch {
    // Fall through to the raw arguments.
  }
  return call.arguments.trim().slice(0, 200) || "help with this request";
}

function prepareSkillSearch(
  call: MarcoToolCall,
  ctx: PipelineContext,
): PreparedToolCall {
  const query = skillQuery(call);
  return {
    call,
    toolName: "search_skills",
    label: query,
    startEvents: [
      {
        type: "tool_started",
        id: call.id,
        name: "search_skills",
        label: query,
      },
    ],
    execute: async () => {
      ctx.metrics.toolCalls += 1;
      try {
        return {
          content: skillToolResult(query),
          events: [
            {
              type: "tool_result",
              id: call.id,
              status: "done" as const,
              summary: "Searched the skill library",
            },
          ],
        };
      } catch {
        return {
          content: JSON.stringify({ error: "Skill search failed." }),
          events: [
            {
              type: "tool_result",
              id: call.id,
              status: "error" as const,
              summary: "Skill search failed.",
            },
          ],
        };
      }
    },
  };
}

async function connectMcp(
  ctx: PipelineContext,
  mode: "research" | "action",
): Promise<McpSandbox | null> {
  if (mode === "research") return null;
  const cached = cachedMcpSandbox();
  if (cached) return cached;
  return within(
    getMcpSandbox((line) => {
      ctx.write({
        type: "terminal",
        id: "mcp",
        title: "MCP console",
        lines: [line],
      });
    }, ctx.signal),
    v6McpConnectWaitMs(),
  );
}

export async function buildV6Tools(input: {
  ctx: PipelineContext;
  mode: "none" | "research" | "action";
}): Promise<V6ToolSet | null> {
  if (input.mode === "none") return null;
  const mcp = await connectMcp(input.ctx, input.mode);
  const runtime = createToolRuntime({
    mcp,
    searchBudget: v6SearchBudget(),
    maxFetches: v6FetchBudget(),
    maxMcpCalls: 4,
    searchAvailable: isWebSearchConfigured(),
  });
  const definitions = [...runtime.definitions];
  if (!definitions.some((definition) => definition.function.name === "search_skills")) {
    definitions.push(SKILL_SEARCH_TOOL);
  }
  return {
    definitions,
    prepare(call) {
      if (call.name === "search_skills") return prepareSkillSearch(call, input.ctx);
      return runtime.prepare(call);
    },
    mcpConnected: Boolean(mcp),
  };
}
