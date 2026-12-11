import type { ConnectorRegistry } from "../../connectors/registry";
import {
  failure,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

export function todoTool(initial: string[] = []): Tool {
  let items = initial.map((text) => ({ text, done: false }));
  return {
    spec: {
      name: "todo",
      description:
        "Read or update a short task checklist. Pass items to replace it, or done to mark the matching item complete.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          items: { type: "array", items: { type: "string" } },
          done: { type: "string" },
        },
      },
      parallelSafe: false,
      risk: "read",
      defaultTimeoutS: 10,
      maxOutputChars: 4_000,
    },
    async run(args): Promise<ToolResult> {
      if (Array.isArray(args.items)) {
        items = args.items
          .filter((value): value is string => typeof value === "string")
          .slice(0, 20)
          .map((text, index) => ({
            text,
            done: items[index]?.text === text ? items[index].done : false,
          }));
      }
      const done = stringArg(args, "done");
      if (done) {
        const match = items.find((item) => item.text === done);
        if (match) match.done = true;
      }
      return success(
        items.length === 0
          ? "The checklist is empty."
          : items
              .map((item) => `${item.done ? "[x]" : "[ ]"} ${item.text}`)
              .join("\n"),
      );
    },
  };
}

export function replanTool(): Tool {
  return {
    spec: {
      name: "replan",
      description:
        "Ask for a new plan when the work revealed the current plan is wrong. Explain what changed and what the new plan must cover. Use at most twice per turn.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["reason"],
        properties: { reason: { type: "string" } },
      },
      parallelSafe: false,
      risk: "read",
      defaultTimeoutS: 10,
      maxOutputChars: 2_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const reason = stringArg(args, "reason");
      if (!reason) return failure("A reason is required.");
      ctx.replan(reason.slice(0, 1_000));
      return success("Replan requested.");
    },
  };
}

export function askUserTool(): Tool {
  return {
    spec: {
      name: "ask_user",
      description:
        "Ask the user one question when a genuine ambiguity blocks progress, for example two matching contacts or two possible files. Offer 2 to 4 concrete options. Never use it for permission or to ask for praise.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["question", "options"],
        properties: {
          question: { type: "string" },
          options: {
            type: "array",
            minItems: 2,
            maxItems: 4,
            items: { type: "string" },
          },
        },
      },
      parallelSafe: false,
      risk: "read",
      defaultTimeoutS: 300,
      maxOutputChars: 4_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const question = stringArg(args, "question");
      const options = Array.isArray(args.options)
        ? args.options
            .filter((value): value is string => typeof value === "string")
            .slice(0, 4)
        : [];
      if (!question || options.length < 2) {
        return failure("Provide a question and 2 to 4 options.");
      }
      const answer = await ctx.askUser({
        question: question.slice(0, 400),
        options,
        callId: ctx.callId,
      });
      return success(`The user chose: ${answer}`);
    },
  };
}

export function toolSearchTool(connectors: ConnectorRegistry): Tool {
  return {
    spec: {
      name: "tool_search",
      description:
        "Search the connected apps for tools that can do a job. Returns tool names and descriptions. Call tool_load with the names you need before using them.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: { query: { type: "string" } },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 10,
      maxOutputChars: 12_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const query = stringArg(args, "query") ?? "";
      await connectors.discover(query, ctx.signal).catch(() => []);
      return success(connectors.toolSearchText(query));
    },
  };
}

export function connectorsStatusTool(connectors: ConnectorRegistry): Tool {
  return {
    spec: {
      name: "connectors_status",
      description:
        "List the MCP servers and connected apps available to this account, their connection state and their tool names. Use this for MCP/connector setup, connection or availability questions instead of tool_search. Never prints URLs, headers or credentials.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 10,
      maxOutputChars: 8_000,
    },
    async run(): Promise<ToolResult> {
      const sources = connectors.connectorNames;
      if (sources.length === 0) {
        return success(
          "No MCP servers or connected apps are configured for this account. Add one in Account → Connectors or Account → MCP.",
        );
      }
      const lines = sources.map((source) => {
        const tools = connectors.allTools
          .filter((tool) => tool.source.name === source.name)
          .map((tool) => tool.alias)
          .slice(0, 10);
        const state = source.connected ? "connected" : "needs reconnecting";
        return `- ${source.name} (${state}) — ${source.description}${
          tools.length > 0 ? `\n  tools: ${tools.join(", ")}` : ""
        }`;
      });
      return success(
        `Configured MCP servers and connected apps:\n${lines.join("\n")}\n\nUse these tools directly. Never expose API keys, bearer tokens or headers.`,
      );
    },
  };
}

export function skillLoadTool(skills: {
  id?: string;
  name: string;
  description?: string;
  instructions: string;
  enabled?: boolean;
}[]): Tool {
  const enabled = skills.filter(
    (skill) => skill.enabled !== false && skill.instructions.trim().length > 0,
  );
  return {
    spec: {
      name: "skill_load",
      description:
        `Load the full instructions for a saved skill. Available skills: ${
          enabled.map((skill) => skill.name).join(", ") || "none"
        }. Use a skill only when its description matches the task.`,
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["name"],
        properties: { name: { type: "string" } },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 10,
      maxOutputChars: 8_000,
    },
    async run(args): Promise<ToolResult> {
      const name = stringArg(args, "name");
      if (!name) return failure("A skill name is required.");
      const skill = enabled.find(
        (entry) =>
          entry.name.toLowerCase() === name.toLowerCase() ||
          entry.id?.toLowerCase() === name.toLowerCase(),
      );
      if (!skill) {
        return failure(
          `Unknown skill "${name}". Available: ${
            enabled.map((entry) => entry.name).join(", ") || "none"
          }.`,
        );
      }
      return success(
        `${skill.name}${skill.description ? `: ${skill.description}` : ""}\n\n${skill.instructions}`,
      );
    },
  };
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function schemaType(definition: Record<string, unknown>): string {
  if (Array.isArray(definition.enum)) {
    return definition.enum.map((value) => String(value)).join(" | ");
  }
  if (definition.type === "array") {
    const items = recordValue(definition.items);
    return `array<${items ? schemaType(items) : "value"}>`;
  }
  if (typeof definition.type === "string") return definition.type;
  if (Array.isArray(definition.anyOf) || Array.isArray(definition.oneOf)) {
    return "value";
  }
  return "value";
}

function schemaSummary(parameters: Record<string, unknown>): string {
  const properties = recordValue(parameters.properties);
  if (!properties || Object.keys(properties).length === 0) {
    return "no argument schema is available";
  }
  const required = new Set(
    Array.isArray(parameters.required)
      ? parameters.required.filter(
          (value): value is string => typeof value === "string",
        )
      : [],
  );
  const fields = Object.entries(properties)
    .slice(0, 18)
    .map(([key, value]) => {
      const definition = recordValue(value) ?? {};
      return `${key}: ${schemaType(definition)}${
        required.has(key) ? " (required)" : ""
      }`;
    });
  const omitted = Math.max(0, Object.keys(properties).length - fields.length);
  return `${fields.join(", ")}${omitted > 0 ? `, +${omitted} more` : ""}`;
}

export function toolLoadTool(connectors: ConnectorRegistry): Tool {
  return {
    spec: {
      name: "tool_load",
      description:
        "Load the full schemas for connected-app tools so you can call them in this turn.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["names"],
        properties: {
          names: { type: "array", items: { type: "string" }, minItems: 1 },
        },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 10,
      maxOutputChars: 4_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const names = Array.isArray(args.names)
        ? args.names.filter((value): value is string => typeof value === "string")
        : [];
      if (names.length === 0) return failure("Provide at least one tool name.");
      const result = connectors.load(names);
      if (result.loaded.length > 0) {
        await connectors.ensureSchemas(result.loaded, ctx.signal);
      }
      const schemas = result.loaded
        .map((alias) => {
          const tool = connectors.find(alias);
          return tool
            ? `${alias}: ${schemaSummary(tool.parameters)}`
            : `${alias}: no argument schema is available`;
        })
        .join("\n");
      return {
        ok: result.loaded.length > 0,
        output: [
          result.loaded.length > 0
            ? `Loaded: ${result.loaded.join(", ")}\n${schemas}\nUse these exact field names and types.`
            : "None of those tools exist.",
          result.missing.length > 0
            ? `Not found: ${result.missing.join(", ")}. Use tool_search to find the right name.`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    },
  };
}
