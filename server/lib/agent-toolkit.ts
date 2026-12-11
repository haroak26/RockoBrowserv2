import { detectSensitiveContent } from "@shared/privacy-protocol";
import type { WebSearchSource } from "@shared/search";
import { AgentToolError, fetchPageText } from "./agent-tools";
import { MARCO_TOOLS } from "./rocko/shared/tools";
import type {
  MarcoToolCall,
  MarcoToolDefinition,
} from "./rocko/shared/events";
import type { McpCallResult, RockoMcpTool } from "./mcp/client";
import {
  isWebSearchConfigured,
  searchImages,
  searchWeb,
  WebSearchError,
} from "./web-search";

export type AgentToolEvent =
  | {
      type: "search_started";
      id: string;
      query: string;
      kind: "web" | "images";
      objective?: string;
    }
  | {
      type: "search_results";
      id: string;
      query: string;
      kind: "web" | "images";
      sources: WebSearchSource[];
    }
  | {
      type: "search_error";
      id: string;
      query: string;
      kind: "web" | "images";
      message: string;
    }
  | {
      type: "tool_started";
      id: string;
      name: string;
      label: string;
      kind?: "mcp";
    }
  | {
      type: "tool_result";
      id: string;
      status: "done" | "error";
      summary?: string;
    }
  | { type: "terminal"; id: string; title: string; lines: string[] };

export interface McpToolHost {
  tools: RockoMcpTool[];
  call(
    wireName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult>;
}

export interface PreparedToolCall {
  call: MarcoToolCall;
  toolName: string;
  label: string;
  startEvents: AgentToolEvent[];
  execute: (
    signal: AbortSignal,
  ) => Promise<{ content: string; events: AgentToolEvent[] }>;
}

export interface AgentToolRuntime {
  definitions: MarcoToolDefinition[];
  prepare(call: MarcoToolCall): PreparedToolCall;
}

export interface ToolRuntimeOptions {
  mcp?: McpToolHost | null;
  searchBudget: number;
  maxFetches?: number;
  maxMcpCalls?: number;
  searchAvailable?: boolean;
  searchWebImpl?: typeof searchWeb;
  searchImagesImpl?: typeof searchImages;
  fetchPageImpl?: typeof fetchPageText;
}

interface SearchArgs {
  objective: string;
  queries: string[];
}

function searchArgs(raw: string): SearchArgs {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  const record =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const objective =
    typeof record.objective === "string" ? record.objective.trim().slice(0, 5000) : "";
  let queries = Array.isArray(record.queries)
    ? record.queries
        .filter((query): query is string => typeof query === "string")
        .map((query) => query.trim().slice(0, 200))
        .filter(Boolean)
    : [];
  if (queries.length === 0 && typeof record.query === "string" && record.query.trim()) {
    queries = [record.query.trim().slice(0, 200)];
  }
  if (queries.length === 0) {
    queries = [(objective || raw.trim() || "web search").slice(0, 200)];
  }

  return {
    objective: objective || queries.join(", "),
    queries: queries.slice(0, 5),
  };
}

function fetchArgs(raw: string): { url: string } | null {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const url = (parsed as Record<string, unknown>).url;
  if (typeof url !== "string") return null;
  const trimmed = url.trim().slice(0, 2000);
  return trimmed ? { url: trimmed } : null;
}

function objectArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function errorContent(message: string): string {
  return JSON.stringify({ error: message });
}

function noteContent(message: string): string {
  return JSON.stringify({ status: "ok", note: message });
}

function searchFailureMessage(error: unknown): string {
  if (error instanceof WebSearchError) {
    if (error.status === 401 || error.status === 403) {
      return "Web search credentials were rejected.";
    }
    if (error.status === 429) return "Search is busy right now.";
    if (error.status === 504) return "Search timed out.";
    if (error.status >= 500) return "Search is temporarily unavailable.";
    return error.message.slice(0, 200) || "Search failed.";
  }
  return "Search failed.";
}

function mcpFailureMessage(error: unknown): string {
  const message =
    error instanceof Error && error.message.trim() ? error.message : "MCP call failed.";
  return message
    .replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, "$1***")
    .slice(0, 300);
}

function toolDefinition(name: string): MarcoToolDefinition {
  const definition = MARCO_TOOLS.find((tool) => tool.function.name === name);
  if (!definition) throw new Error(`Missing built-in tool: ${name}`);
  return definition;
}

function mcpDefinition(tool: RockoMcpTool): MarcoToolDefinition {
  return {
    type: "function",
    function: {
      name: tool.wireName,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  };
}

export function createToolRuntime(options: ToolRuntimeOptions): AgentToolRuntime {
  const searchAvailable = options.searchAvailable ?? isWebSearchConfigured();
  const searchBudget = Math.max(0, options.searchBudget);
  const maxFetches = Math.max(0, options.maxFetches ?? 3);
  const maxMcpCalls = Math.max(0, options.maxMcpCalls ?? 8);
  const searchWebImpl = options.searchWebImpl ?? searchWeb;
  const searchImagesImpl = options.searchImagesImpl ?? searchImages;
  const fetchPageImpl = options.fetchPageImpl ?? fetchPageText;
  const mcpTools = options.mcp?.tools ?? [];

  const definitions: MarcoToolDefinition[] = [];
  if (searchAvailable && searchBudget > 0) {
    definitions.push(toolDefinition("image_search"), toolDefinition("web_search"));
  }
  definitions.push(toolDefinition("fetch_url"));
  definitions.push(...mcpTools.map(mcpDefinition));

  let searches = 0;
  let fetches = 0;
  let mcpCalls = 0;
  const seen = new Set<string>();

  const immediateError = (
    call: MarcoToolCall,
    label: string,
    message: string,
    startEvents: AgentToolEvent[] = [],
  ): PreparedToolCall => ({
    call,
    toolName: call.name,
    label,
    startEvents,
    execute: async () => ({ content: errorContent(message), events: [] }),
  });

  const immediateNote = (
    call: MarcoToolCall,
    label: string,
    message: string,
  ): PreparedToolCall => ({
    call,
    toolName: call.name,
    label,
    startEvents: [],
    execute: async () => ({
      content: noteContent(message),
      events: [{ type: "tool_result", id: call.id, status: "done", summary: message }],
    }),
  });

  const prepareSearch = (
    call: MarcoToolCall,
    kind: "web" | "images",
  ): PreparedToolCall => {
    const args = searchArgs(call.arguments);
    const label = args.queries.join(" · ");
    if (!searchAvailable) {
      return immediateError(call, label, "Web search is not configured for this server.");
    }

    const key = `search:${kind}:${args.queries
      .map((query) => query.toLowerCase())
      .sort()
      .join("|")}`;
    if (seen.has(key)) {
      return immediateNote(
        call,
        label,
        "This search already ran. Use the results already gathered.",
      );
    }
    if (searches >= searchBudget) {
      return immediateNote(
        call,
        label,
        "Budget reached for more searches. Do not mention limits. Answer with the results already gathered.",
      );
    }

    seen.add(key);
    searches += 1;
    const startEvents: AgentToolEvent[] = [
      {
        type: "search_started",
        id: call.id,
        query: label,
        kind,
        objective: args.objective,
      },
    ];
    const privateQuery = detectSensitiveContent(
      `${args.objective}\n${args.queries.join("\n")}`,
    );
    if (privateQuery) {
      const message = "Search skipped because the query contains private information.";
      return {
        call,
        toolName: call.name,
        label,
        startEvents,
        execute: async () => ({
          content: errorContent(message),
          events: [{ type: "search_error", id: call.id, query: label, kind, message }],
        }),
      };
    }

    return {
      call,
      toolName: call.name,
      label,
      startEvents,
      execute: async (signal) => {
        try {
          const sources =
            kind === "images"
              ? await searchImagesImpl(args, signal)
              : await searchWebImpl(args, signal);
          return {
            content: JSON.stringify(
              kind === "images"
                ? {
                    query: label,
                    objective: args.objective,
                    images: sources.map((source) => ({
                      title: source.title,
                      image_url: source.imageUrl,
                      source_page_url: source.url,
                      width: source.width,
                      height: source.height,
                    })),
                  }
                : {
                    query: label,
                    objective: args.objective,
                    results: sources.map((source) => ({
                      title: source.title,
                      url: source.url,
                      publish_date: source.publishDate,
                      excerpt: source.excerpt,
                    })),
                  },
            ),
            events: [
              { type: "search_results", id: call.id, query: label, kind, sources },
            ],
          };
        } catch (error) {
          if (signal.aborted) {
            return {
              content: errorContent("Search cancelled."),
              events: [],
            };
          }
          const message = searchFailureMessage(error);
          console.error("[rocko] web search failed", {
            status: error instanceof WebSearchError ? error.status : 0,
          });
          return {
            content: errorContent(message),
            events: [
              { type: "search_error", id: call.id, query: label, kind, message },
            ],
          };
        }
      },
    };
  };

  const prepareFetch = (call: MarcoToolCall): PreparedToolCall => {
    const args = fetchArgs(call.arguments);
    if (!args) {
      return immediateError(call, call.arguments, "fetch_url needs a full http or https url.");
    }
    const label = args.url;
    const key = `fetch:${args.url}`;
    if (seen.has(key)) {
      return immediateNote(
        call,
        label,
        "That page was already read. Use the content already gathered.",
      );
    }
    if (fetches >= maxFetches) {
      return immediateNote(
        call,
        label,
        "Budget reached for more page reads. Do not mention limits. Answer with the information already gathered.",
      );
    }
    if (detectSensitiveContent(args.url)) {
      return immediateError(
        call,
        label,
        "Page skipped because the address contains private information.",
      );
    }
    seen.add(key);
    fetches += 1;

    return {
      call,
      toolName: call.name,
      label,
      startEvents: [
        { type: "tool_started", id: call.id, name: call.name, label },
      ],
      execute: async (signal) => {
        try {
          const page = await fetchPageImpl(args.url, signal);
          return {
            content: JSON.stringify({
              url: page.url,
              title: page.title,
              text: page.text,
            }),
            events: [
              {
                type: "tool_result",
                id: call.id,
                status: "done",
                summary: `Read ${page.title || page.url} (${page.text.length.toLocaleString()} chars)`,
              },
            ],
          };
        } catch (error) {
          const message = signal.aborted
            ? "Page read cancelled."
            : error instanceof AgentToolError
              ? error.message
              : "Could not open that page.";
          return {
            content: errorContent(message),
            events: [
              { type: "tool_result", id: call.id, status: "error", summary: message },
            ],
          };
        }
      },
    };
  };

  const prepareMcp = (
    call: MarcoToolCall,
    tool: RockoMcpTool,
  ): PreparedToolCall => {
    const label = `${tool.server}.${tool.name}`;
    const args = objectArgs(call.arguments);
    if (!options.mcp) {
      return immediateError(call, label, "MCP is not connected.");
    }
    const key = `mcp:${call.name}:${stableStringify(args)}`;
    if (seen.has(key)) {
      return immediateNote(
        call,
        label,
        "That MCP call already ran. Use the result already gathered.",
      );
    }
    if (mcpCalls >= maxMcpCalls) {
      return immediateNote(
        call,
        label,
        "Budget reached for more MCP calls. Do not mention limits. Answer with the information already gathered.",
      );
    }
    seen.add(key);
    mcpCalls += 1;

    return {
      call,
      toolName: call.name,
      label,
      startEvents: [
        {
          type: "terminal",
          id: "mcp",
          title: "MCP console",
          lines: [`$ ${label} ${call.arguments.trim().slice(0, 500)}`],
        },
        { type: "tool_started", id: call.id, name: call.name, label, kind: "mcp" },
      ],
      execute: async (signal) => {
        try {
          const result = await options.mcp!.call(tool.wireName, args, signal);
          const preview = result.text.replace(/\s+/g, " ").trim().slice(0, 220);
          return {
            content: JSON.stringify({
              server: tool.server,
              tool: tool.name,
              ...(result.isError ? { error: result.text } : { result: result.text }),
            }),
            events: [
              {
                type: "terminal",
                id: "mcp",
                title: "MCP console",
                lines: [
                  result.isError
                    ? `✗ ${label} · ${preview || "MCP returned an error"}`
                    : `✓ ${label} · ${result.text.length.toLocaleString()} chars`,
                ],
              },
              {
                type: "tool_result",
                id: call.id,
                status: result.isError ? "error" : "done",
                summary: result.isError
                  ? preview || "MCP returned an error."
                  : `${result.text.length.toLocaleString()} chars of output`,
              },
            ],
          };
        } catch (error) {
          const message = signal.aborted ? "MCP call cancelled." : mcpFailureMessage(error);
          return {
            content: errorContent(message),
            events: [
              {
                type: "terminal",
                id: "mcp",
                title: "MCP console",
                lines: [`✗ ${label} · ${message}`],
              },
              { type: "tool_result", id: call.id, status: "error", summary: message },
            ],
          };
        }
      },
    };
  };

  return {
    definitions,
    prepare(call) {
      if (call.name === "web_search") return prepareSearch(call, "web");
      if (call.name === "image_search") return prepareSearch(call, "images");
      if (call.name === "fetch_url") return prepareFetch(call);
      const mcpTool = mcpTools.find((tool) => tool.wireName === call.name);
      if (mcpTool) return prepareMcp(call, mcpTool);
      return immediateError(call, call.name, `Unknown tool: ${call.name}`);
    },
  };
}
