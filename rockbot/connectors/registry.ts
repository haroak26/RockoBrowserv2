import type { ToolRisk } from "../../shared/rockbot/events";
import type { Tool, ToolContext, ToolResult } from "../tools/base";
import { failure, success } from "../tools/base";

export interface ConnectorToolDescriptor {
  name: string;
  /** Optional model-facing alias; defaults to namespace__name. */
  alias?: string;
  label?: string;
  description: string;
  parameters: Record<string, unknown>;
  readOnly?: boolean;
  destructive?: boolean;
}

export interface ConnectorSource {
  id: string;
  name: string;
  description: string;
  namespace: string;
  connected: boolean;
  authError?: string;
  listTools(signal?: AbortSignal): Promise<ConnectorToolDescriptor[]>;
  /** Lazy discovery for providers that hide tools behind a search API. */
  searchTools?(
    query: string,
    signal?: AbortSignal,
  ): Promise<ConnectorToolDescriptor[]>;
  callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ text: string; isError: boolean }>;
  /** Hydrate full schemas for tools discovered through a lazy provider. */
  fetchSchemas?(names: string[], signal?: AbortSignal): Promise<void>;
  reconnectUrl?: string;
}

export interface RegisteredConnectorTool {
  alias: string;
  source: ConnectorSource;
  sourceName: string;
  label?: string;
  description: string;
  parameters: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

function aliasFor(namespace: string, name: string): string {
  return `${slug(namespace) || "app"}__${slug(name) || "tool"}`.slice(0, 64);
}

function risk(tool: RegisteredConnectorTool): ToolRisk {
  return tool.destructive || !tool.readOnly ? "external" : "external";
}

/**
 * Holds connected-app metadata without loading every schema into the prompt.
 * The model sees connector names plus `tool_search` / `tool_load`; loaded
 * tools join the active tool set for the rest of the turn.
 */
export class ConnectorRegistry {
  private readonly sources: ConnectorSource[] = [];
  private readonly tools = new Map<string, RegisteredConnectorTool>();
  private readonly loaded = new Set<string>();
  private readonly errors: string[] = [];

  private registerDescriptor(
    source: ConnectorSource,
    descriptor: ConnectorToolDescriptor,
  ): RegisteredConnectorTool | null {
    const alias =
      descriptor.alias ??
      aliasFor(source.namespace || source.name, descriptor.name);
    if (this.tools.has(alias)) return this.tools.get(alias) ?? null;
    const tool: RegisteredConnectorTool = {
      alias,
      source,
      sourceName: descriptor.name,
      ...(descriptor.label ? { label: descriptor.label } : {}),
      description: descriptor.description,
      parameters: descriptor.parameters,
      readOnly: descriptor.readOnly === true,
      destructive: descriptor.destructive === true,
    };
    this.tools.set(alias, tool);
    return tool;
  }

  async register(source: ConnectorSource): Promise<void> {
    this.sources.push(source);
    if (!source.connected) {
      this.errors.push(
        `${source.name} needs reconnecting${source.authError ? `: ${source.authError}` : "."}`,
      );
      return;
    }
    try {
      const descriptors = await source.listTools();
      for (const descriptor of descriptors) this.registerDescriptor(source, descriptor);
    } catch (error) {
      this.errors.push(
        `${source.name} could not list its tools: ${
          error instanceof Error ? error.message.slice(0, 160) : "unknown error"
        }`,
      );
    }
  }

  /** Expand the catalog using lazy provider discovery. */
  async discover(
    query: string,
    signal?: AbortSignal,
  ): Promise<RegisteredConnectorTool[]> {
    const before = new Set(this.tools.keys());
    for (const source of this.sources) {
      if (!source.connected || !source.searchTools) continue;
      try {
        const descriptors = await source.searchTools(query, signal);
        for (const descriptor of descriptors) this.registerDescriptor(source, descriptor);
      } catch (error) {
        this.errors.push(
          `${source.name} search failed: ${
            error instanceof Error ? error.message.slice(0, 160) : "unknown error"
          }`,
        );
      }
    }
    return [...this.tools.entries()]
      .filter(([alias]) => !before.has(alias))
      .map(([, tool]) => tool);
  }

  loadAll(names: string[], limit = 12): string[] {
    return this.load(names.slice(0, limit)).loaded;
  }

  /**
   * Pull complete schemas for loaded tools from providers that only returned
   * a schema reference during discovery, then refresh the registry entries.
   */
  async ensureSchemas(names: string[], signal?: AbortSignal): Promise<void> {
    const bySource = new Map<ConnectorSource, Set<string>>();
    for (const name of names) {
      const tool = this.find(name);
      if (!tool || !tool.source.fetchSchemas) continue;
      const aliases = bySource.get(tool.source) ?? new Set<string>();
      aliases.add(tool.alias);
      bySource.set(tool.source, aliases);
    }
    for (const [source, aliases] of bySource) {
      if (!source.fetchSchemas) continue;
      try {
        await source.fetchSchemas([...aliases], signal);
      } catch (error) {
        this.errors.push(
          `${source.name} schema lookup failed: ${
            error instanceof Error ? error.message.slice(0, 160) : "unknown error"
          }`,
        );
        continue;
      }
      try {
        const descriptors = await source.listTools();
        for (const descriptor of descriptors) {
          const alias =
            descriptor.alias ??
            aliasFor(source.namespace || source.name, descriptor.name);
          const existing = this.tools.get(alias);
          if (!existing) {
            this.registerDescriptor(source, descriptor);
            continue;
          }
          this.tools.set(alias, {
            ...existing,
            description: descriptor.description || existing.description,
            parameters: descriptor.parameters,
            readOnly: descriptor.readOnly === true,
            destructive: descriptor.destructive === true,
          });
        }
      } catch (error) {
        this.errors.push(
          `${source.name} could not refresh schemas: ${
            error instanceof Error ? error.message.slice(0, 160) : "unknown error"
          }`,
        );
      }
    }
  }

  get connectorNames(): { name: string; description: string; connected: boolean }[] {
    return this.sources.map((source) => ({
      name: source.name,
      description: source.description,
      connected: source.connected,
    }));
  }

  get connectorErrors(): string[] {
    return [...this.errors];
  }

  get allTools(): RegisteredConnectorTool[] {
    return [...this.tools.values()];
  }

  search(query: string, limit = 12): RegisteredConnectorTool[] {
    const clean = query.toLowerCase().trim();
    const tokens = clean.split(/\s+/).filter((token) => token.length > 1);
    const scored = this.allTools
      .map((tool) => {
        const haystack = `${tool.alias} ${tool.sourceName} ${tool.description} ${tool.source.name}`.toLowerCase();
        let score = 0;
        if (clean && haystack.includes(clean)) score += 8;
        for (const token of tokens) {
          if (haystack.includes(token)) score += 2;
        }
        if (tool.readOnly) score += 0.2;
        return { tool, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score);
    return scored.slice(0, limit).map((entry) => entry.tool);
  }

  find(name: string): RegisteredConnectorTool | undefined {
    const clean = name.trim();
    if (this.tools.has(clean)) return this.tools.get(clean);
    const lower = clean.toLowerCase();
    return this.allTools.find(
      (tool) =>
        tool.alias.toLowerCase() === lower ||
        tool.sourceName.toLowerCase() === lower ||
        tool.alias.endsWith(`__${lower}`),
    );
  }

  load(names: string[]): { loaded: string[]; missing: string[] } {
    const loaded: string[] = [];
    const missing: string[] = [];
    for (const name of names) {
      const tool = this.find(name);
      if (!tool) {
        missing.push(name);
        continue;
      }
      this.loaded.add(tool.alias);
      loaded.push(tool.alias);
    }
    return { loaded, missing };
  }

  loadedNames(): string[] {
    return [...this.loaded];
  }

  loadedTools(): Tool[] {
    return [...this.loaded]
      .map((alias) => this.tools.get(alias))
      .filter((tool): tool is RegisteredConnectorTool => Boolean(tool))
      .map((tool) => connectorTool(tool));
  }

  toolSearchText(query: string): string {
    const matches = this.search(query);
    if (this.allTools.length === 0) {
      const errors = this.errors.length > 0 ? `\n${this.errors.join("\n")}` : "";
      return `No connected app tools are available.${errors}`;
    }
    if (matches.length === 0) {
      return `No tools matched "${query}". Connected apps: ${this.sources
        .filter((source) => source.connected)
        .map((source) => source.name)
        .join(", ") || "none"}.`;
    }
    return matches
      .map(
        (tool) =>
          `${tool.alias} — ${tool.description}${
            tool.destructive ? " [changes data]" : tool.readOnly ? " [read]" : ""
          }`,
      )
      .join("\n");
  }

  /** Groups values are unused by the UI except for parallel boxes. */
  get riskFor(): (tool: RegisteredConnectorTool) => ToolRisk {
    return risk;
  }
}

function connectorTool(tool: RegisteredConnectorTool): Tool {
  return {
    spec: {
      name: tool.alias,
      ...(tool.label ? { label: tool.label } : {}),
      description: `${tool.description} (${tool.source.name})`,
      parameters: tool.parameters,
      parallelSafe: tool.readOnly,
      risk: risk(tool),
      readOnly: tool.readOnly,
      destructive: tool.destructive,
      defaultTimeoutS: 90,
      maxOutputChars: 20_000,
    },
    async run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
      try {
        const result = await tool.source.callTool(
          tool.sourceName,
          args,
          ctx.signal,
        );
        return result.isError ? failure(result.text) : success(result.text);
      } catch (error) {
        return failure(
          error instanceof Error
            ? error.message.slice(0, 2_000)
            : "The connected app call failed.",
        );
      }
    },
  };
}
