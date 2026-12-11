import { getUserMcpSandbox } from "../../../../mcp/client";
import type { McpServerConfig, RockoMcpTool } from "../../../../mcp/client";
import type { Capability, CapabilityResult } from "../types";
import { inferRisk, cleanModelName } from "../policy";
import { extractEvidence } from "../evidence";
import { humanizeIdentifier, sanitizeText, stepDisplay } from "../../display";

type McpSandbox = NonNullable<Awaited<ReturnType<typeof getUserMcpSandbox>>>;

function firstLine(value: string): string {
  const line = value.split("\n").find((entry) => entry.trim());
  return (line ?? "").trim().slice(0, 160);
}

function extractJson(text: string): unknown {
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function mcpCapability(
  sandbox: McpSandbox,
  tool: RockoMcpTool,
): Capability {
  const label = sanitizeText(humanizeIdentifier(tool.name), 80);
  const annotations = tool.annotations;
  const risk = inferRisk({
    name: tool.name,
    description: tool.description,
    annotations,
  });
  return {
    id: `mcp:${tool.server}:${tool.name}`,
    source: "mcp",
    modelName: cleanModelName(`${tool.server}_${tool.name}`, "connected_app"),
    kind: "action",
    risk,
    annotations,
    display: stepDisplay({
      title: `Using ${label}`,
      titleDone: `Used ${label}`,
    }),
    description: sanitizeText(
      tool.description.replace(/^MCP tool [^.]+\.\s*/i, ""),
      500,
    ),
    parameters:
      tool.inputSchema && typeof tool.inputSchema === "object"
        ? tool.inputSchema
        : { type: "object", properties: {} },
    async execute(args, ctx): Promise<CapabilityResult> {
      const result = await sandbox.call(tool.wireName, args, ctx.signal);
      const parsed = extractJson(result.text);
      const evidence = parsed ? extractEvidence(parsed) : [];
      if (result.isError) {
        return {
          ok: false,
          failure: true,
          summary: firstLine(result.text) || "The connected app returned an error.",
          content: `The action failed:\n${result.text.slice(0, 6_000)}`,
          evidence,
          raw: result.text,
        };
      }
      return {
        ok: true,
        summary: firstLine(result.text) || "Done",
        content: `RESULT:\n${result.text.slice(0, 12_000)}`,
        evidence,
        raw: result.text,
      };
    },
  };
}

export async function createMcpCapabilities(input: {
  owner: string;
  configs: McpServerConfig[];
  signal: AbortSignal;
  log: (line: string) => void;
}): Promise<{ capabilities: Capability[]; sandbox: McpSandbox | null }> {
  if (input.configs.length === 0) return { capabilities: [], sandbox: null };
  const sandbox = await getUserMcpSandbox(
    input.owner,
    input.configs,
    input.log,
    input.signal,
  );
  if (!sandbox) return { capabilities: [], sandbox: null };
  const capabilities: Capability[] = [];
  for (const tool of sandbox.tools) {
    if (/^composio_/i.test(tool.name) || /composio/i.test(tool.server)) continue;
    capabilities.push(mcpCapability(sandbox, tool));
  }
  return { capabilities, sandbox };
}

export function findComposioTools(
  sandbox: McpSandbox,
): {
  search: RockoMcpTool | null;
  schema: RockoMcpTool | null;
  execute: RockoMcpTool | null;
} {
  const find = (needle: string) =>
    sandbox.tools.find((tool) => tool.name.toLowerCase().includes(needle)) ?? null;
  return {
    search: find("search_tools"),
    schema: find("get_tool_schema"),
    execute:
      find("multi_execute_tool") ?? find("proxy_execute") ?? find("execute_tool"),
  };
}
