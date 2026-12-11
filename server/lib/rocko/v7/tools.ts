import type { AgentToolEvent } from "../shared/events";
import type {
  MarcoToolCall,
  MarcoToolDefinition,
} from "../shared/events";
import type { PipelineContext } from "../shared/types";
import type { PreparedToolCall } from "../../agent-toolkit";
import { buildV6Tools } from "../v6/tools";
import { calculate } from "./calculator";
import { clock } from "./datetime";

export interface V7ToolSet {
  definitions: MarcoToolDefinition[];
  prepare(call: MarcoToolCall): PreparedToolCall;
}

const CALCULATOR_TOOL: MarcoToolDefinition = {
  type: "function",
  function: {
    name: "calculator",
    description:
      "Evaluate a mathematical expression with + - * / % ^, parentheses and one-argument functions sqrt, abs, round, floor, ceil, sin, cos, tan, log, ln, exp. Use it for arithmetic, percentages and unit-free calculations instead of guessing.",
    parameters: {
      type: "object",
      properties: {
        expression: {
          type: "string",
          description: "The expression to evaluate, for example (1250 * 0.18) / 3.",
        },
      },
      required: ["expression"],
      additionalProperties: false,
    },
  },
};

const DATETIME_TOOL: MarcoToolDefinition = {
  type: "function",
  function: {
    name: "datetime",
    description:
      "Get the current date, time and weekday in a timezone, optionally offset by a number of days. Use it for scheduling, deadlines and relative-date questions instead of guessing.",
    parameters: {
      type: "object",
      properties: {
        timezone: {
          type: "string",
          description: "An IANA timezone such as Europe/London or America/New_York. Defaults to UTC.",
        },
        offset_days: {
          type: "number",
          description: "Days to add to the current date. Use a negative number for the past.",
        },
      },
      additionalProperties: false,
    },
  },
};

function args(call: MarcoToolCall): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(call.arguments);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toolEvents(
  call: MarcoToolCall,
  name: string,
  label: string,
  status: "done" | "error",
  summary: string,
): AgentToolEvent[] {
  return [
    { type: "tool_started", id: call.id, name, label },
    { type: "tool_result", id: call.id, status, summary },
  ];
}

function prepareCalculator(
  call: MarcoToolCall,
  ctx: PipelineContext,
): PreparedToolCall {
  const record = args(call);
  const expression =
    typeof record.expression === "string"
      ? record.expression
      : call.arguments.trim();
  const label = expression.slice(0, 120) || "calculate";
  const cheapEvents = toolEvents(call, "calculator", label, "done", "Calculated");
  return {
    call,
    toolName: "calculator",
    label,
    startEvents: cheapEvents.slice(0, 1),
    execute: async () => {
      ctx.metrics.toolCalls += 1;
      const result = calculate(expression);
      const content = result.ok
        ? JSON.stringify({
            status: "ok",
            expression,
            value: result.value,
            formatted: result.formatted,
          })
        : JSON.stringify({
            status: "error",
            expression,
            error: result.error ?? "Could not calculate that.",
          });
      return {
        content,
        events: [
          {
            type: "tool_result",
            id: call.id,
            status: result.ok ? "done" : "error",
            summary: result.ok
              ? `Calculated ${expression} = ${result.formatted}`
              : result.error ?? "Could not calculate that.",
          },
        ],
      };
    },
  };
}

function prepareDatetime(
  call: MarcoToolCall,
  ctx: PipelineContext,
): PreparedToolCall {
  const record = args(call);
  const timezone =
    typeof record.timezone === "string" ? record.timezone : undefined;
  const offsetDays =
    typeof record.offset_days === "number" ? record.offset_days : 0;
  const label = timezone ?? "UTC";
  return {
    call,
    toolName: "datetime",
    label,
    startEvents: [
      { type: "tool_started", id: call.id, name: "datetime", label },
    ],
    execute: async () => {
      ctx.metrics.toolCalls += 1;
      const result = clock(timezone, offsetDays);
      return {
        content: JSON.stringify(result),
        events: [
          {
            type: "tool_result",
            id: call.id,
            status: result.ok ? "done" : "error",
            summary: `${result.weekday} ${result.date} ${result.time} ${result.timezone}`,
          },
        ],
      };
    },
  };
}

function unknownTool(call: MarcoToolCall): PreparedToolCall {
  return {
    call,
    toolName: call.name,
    label: call.name,
    startEvents: [],
    execute: async () => ({
      content: JSON.stringify({
        status: "error",
        error: `Unknown tool: ${call.name}`,
      }),
      events: [
        {
          type: "tool_result",
          id: call.id,
          status: "error",
          summary: `Unknown tool: ${call.name}`,
        },
      ],
    }),
  };
}

export async function buildV7Tools(input: {
  ctx: PipelineContext;
  mode: "none" | "research" | "action";
  allowlist: string[];
}): Promise<V7ToolSet | null> {
  if (input.mode === "none") return null;
  const base = await buildV6Tools({ ctx: input.ctx, mode: input.mode });
  const allow = new Set(input.allowlist);
  const definitions = [
    ...(base?.definitions ?? []),
    CALCULATOR_TOOL,
    DATETIME_TOOL,
  ].filter((definition) => allow.size === 0 || allow.has(definition.function.name));
  if (definitions.length === 0) return null;
  const names = new Set(definitions.map((definition) => definition.function.name));
  return {
    definitions,
    prepare(call) {
      if (!names.has(call.name)) return unknownTool(call);
      if (call.name === "calculator") return prepareCalculator(call, input.ctx);
      if (call.name === "datetime") return prepareDatetime(call, input.ctx);
      return base?.prepare(call) ?? unknownTool(call);
    },
  };
}
