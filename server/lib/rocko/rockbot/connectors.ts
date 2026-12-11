import type { UserMcpServerConfig } from "@shared/schema";
import {
  ConnectorRegistry,
  type ConnectorSource,
  type ConnectorToolDescriptor,
} from "../../../../rockbot/connectors/registry";
import { getUserMcpSandbox } from "../../mcp/client";
import { ComposioSource, findComposioMeta } from "./composio";

function namespace(value: string): string {
  return value
    .toLowerCase()
    .replace(/composio apps?/g, "composio")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24) || "app";
}

function isComposioServer(server: string): boolean {
  return /composio/i.test(server);
}

function isMetaTool(name: string): boolean {
  return /^composio_/i.test(name) || /^(?:search_tools|get_tool_schemas?|multi_execute_tool|proxy_execute|execute_tool)$/i.test(name);
}

/**
 * Bridges MCP servers into RockBot. Composio is treated as a lazy discovery
 * provider: its search/schema/execute meta-tools never reach the model, and
 * concrete app tools are preloaded for the turn.
 */
export async function buildConnectorRegistry(input: {
  owner: string;
  servers: UserMcpServerConfig[];
  useCase: string;
  signal: AbortSignal;
  log: (line: string) => void;
  registry?: ConnectorRegistry;
}): Promise<ConnectorRegistry> {
  const registry = input.registry ?? new ConnectorRegistry();
  if (input.servers.length === 0) return registry;
  const configs = input.servers
    .filter((server) => server.enabled !== false && server.url)
    .map((server) => ({
      name: server.name,
      url: server.url,
      ...(server.headers ? { headers: server.headers } : {}),
    }));
  if (configs.length === 0) return registry;
  let sandbox: Awaited<ReturnType<typeof getUserMcpSandbox>> = null;
  try {
    sandbox = await getUserMcpSandbox(
      input.owner,
      configs,
      input.log,
      input.signal,
    );
  } catch (error) {
    input.log(
      `connectors unavailable · ${
        error instanceof Error ? error.message.slice(0, 160) : "connection failed"
      }`,
    );
    return registry;
  }
  if (!sandbox) return registry;

  const userGroups = new Map<string, typeof sandbox.tools>();
  const composioTools: typeof sandbox.tools = [];
  for (const tool of sandbox.tools) {
    if (isComposioServer(tool.server) || /^COMPOSIO_/i.test(tool.name)) {
      composioTools.push(tool);
      continue;
    }
    const list = userGroups.get(tool.server) ?? [];
    list.push(tool);
    userGroups.set(tool.server, list);
  }

  for (const [server, tools] of userGroups) {
    const usable = tools.filter((tool) => !/^composio_/i.test(tool.name));
    if (usable.length === 0) continue;
    const source: ConnectorSource = {
      id: `mcp:${server}`,
      name: server,
      description: `${usable.length} tools from ${server}.`,
      namespace: namespace(server),
      connected: true,
      async listTools(): Promise<ConnectorToolDescriptor[]> {
        return usable.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
          readOnly: tool.annotations?.readOnly === true,
          destructive: tool.annotations?.destructive === true,
        }));
      },
      async callTool(name, args, signal) {
        const tool = usable.find((entry) => entry.name === name);
        if (!tool) throw new Error(`Unknown ${server} tool: ${name}`);
        return sandbox.call(tool.wireName, args, signal);
      },
    };
    await registry.register(source);
  }

  if (composioTools.length > 0) {
    const meta = findComposioMeta({
      tools: composioTools,
      call: (wireName, args, signal) =>
        sandbox.call(wireName, args, signal),
    });
    if (meta.search && meta.execute) {
      const source = new ComposioSource(
        {
          tools: composioTools,
          call: (wireName, args, signal) =>
            sandbox.call(wireName, args, signal),
        },
        meta,
        input.owner,
        input.log,
      );
      if (input.useCase.trim()) {
        await source.searchTools(input.useCase, input.signal);
      }
      await registry.register(source);
      registry.loadAll(source.aliases(), 8);
      input.log(
        `composio ready · ${source.aliases().length} concrete tools`,
      );
    } else {
      input.log("composio meta-tools not found; using direct tools");
      const direct = composioTools.filter((tool) => !isMetaTool(tool.name));
      if (direct.length > 0) {
        const source: ConnectorSource = {
          id: "composio:direct",
          name: "Connected apps",
          description: `${direct.length} connected app tools.`,
          namespace: "app",
          connected: true,
          async listTools() {
            return direct.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.inputSchema,
              readOnly: tool.annotations?.readOnly === true,
              destructive: tool.annotations?.destructive === true,
            }));
          },
          async callTool(name, args, signal) {
            const tool = direct.find((entry) => entry.name === name);
            if (!tool) throw new Error(`Unknown connected app tool: ${name}`);
            return sandbox.call(tool.wireName, args, signal);
          },
        };
        await registry.register(source);
      }
    }
  }
  return registry;
}
