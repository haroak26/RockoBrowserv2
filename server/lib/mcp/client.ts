import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { assertPublicUrl } from "../agent-tools";

const MAX_SERVERS = 3;
const MAX_TOOLS = 40;
const CONNECT_TIMEOUT_MS = 8_000;
const CALL_TIMEOUT_MS = 90_000;
const MAX_RESULT_CHARS = 12_000;
const VALIDATED_HOST_TTL_MS = 60_000;
const SANDBOX_CACHE_TTL_MS = 30 * 60_000;

export interface McpServerConfig {
  name: string;
  url: string;
  headers?: Record<string, string>;
}

export interface RockoMcpTool {
  wireName: string;
  server: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnly?: boolean;
    destructive?: boolean;
    openWorld?: boolean;
  };
}

interface McpConnection {
  server: string;
  client: Client;
  tools: RockoMcpTool[];
}

interface ToolEntry {
  connection: McpConnection;
  tool: RockoMcpTool;
}

export interface McpCallResult {
  text: string;
  isError: boolean;
}

function cleanName(value: string, fallback: string): string {
  const clean = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return clean || fallback;
}

function wireName(serverIndex: number, toolName: string): string {
  const clean = toolName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `mcp_${serverIndex}_${clean || "tool"}`.slice(0, 64);
}

function headers(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([key, header]) => [key.slice(0, 80), header.slice(0, 2000)] as const)
    .slice(0, 10);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function parseMcpServerConfig(raw: string): McpServerConfig[] {
  if (!raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.warn("[rocko] ROCKO_MCP_SERVERS is not valid JSON");
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const configs: McpServerConfig[] = [];
  const used = new Set<string>();
  parsed.slice(0, MAX_SERVERS).forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!url) return;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return;
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return;

    const base = cleanName(
      typeof record.name === "string" ? record.name : parsedUrl.hostname,
      `server${index + 1}`,
    );
    let name = base;
    let suffix = 2;
    while (used.has(name)) {
      name = `${base}_${suffix}`.slice(0, 24);
      suffix += 1;
    }
    used.add(name);
    configs.push({
      name,
      url: parsedUrl.toString(),
      ...(headers(record.headers) ? { headers: headers(record.headers) } : {}),
    });
  });
  return configs;
}

export function configuredMcpServers(): McpServerConfig[] {
  return parseMcpServerConfig((process.env.ROCKO_MCP_SERVERS ?? "").trim());
}

function errorText(error: unknown): string {
  const message =
    error instanceof Error && error.message.trim()
      ? error.message
      : "connection failed";
  return message
    .replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, "$1***")
    .slice(0, 200);
}

export function mcpAllowsPrivateHosts(): boolean {
  const value = (process.env.ROCKO_MCP_ALLOW_PRIVATE ?? "").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(value);
}

function isLoopbackHost(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1"
  );
}

function sandboxFetch(configuredOrigins: Set<string>): typeof fetch {
  const validated = new Map<string, number>();
  const allowPrivate = mcpAllowsPrivateHosts();
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    const trustedPrivate =
      configuredOrigins.has(url.origin) && (allowPrivate || isLoopbackHost(url));
    const now = Date.now();
    const expires = validated.get(url.origin) ?? 0;
    if (!trustedPrivate && expires <= now) {
      await assertPublicUrl(url);
      validated.set(url.origin, now + VALIDATED_HOST_TTL_MS);
    }
    return fetch(input, init);
  }) as typeof fetch;
}

function structuredText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const structured = (result as { structuredContent?: unknown }).structuredContent;
  if (structured === undefined) return "";
  try {
    return JSON.stringify(structured).slice(0, MAX_RESULT_CHARS);
  } catch {
    return "";
  }
}

function resultText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  const structured = structuredText(result);
  if (!Array.isArray(content)) return structured;
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string") {
      parts.push(record.text);
      continue;
    }
    if (record.type === "resource" && record.resource && typeof record.resource === "object") {
      const resource = record.resource as Record<string, unknown>;
      if (typeof resource.text === "string") {
        parts.push(resource.text);
      } else if (typeof resource.uri === "string") {
        parts.push(`[resource ${resource.uri}]`);
      }
      continue;
    }
    if (record.type === "image") {
      parts.push(`[image${typeof record.mimeType === "string" ? ` ${record.mimeType}` : ""}]`);
      continue;
    }
    parts.push(`[${String(record.type ?? "content")}]`);
  }
  const text = parts.join("\n");
  if (!structured) return text.slice(0, MAX_RESULT_CHARS);
  if (!text.trim()) return structured;
  if (text.includes(structured)) return text.slice(0, MAX_RESULT_CHARS);
  // MCP error envelopes often carry only a generic count in `content` while
  // the actionable per-tool details live in `structuredContent`.
  if (structured && (text.length < 2_000 || /tools? failed/i.test(text))) {
    return `${text}\nSTRUCTURED: ${structured}`.slice(0, MAX_RESULT_CHARS);
  }
  return text.slice(0, MAX_RESULT_CHARS);
}

export class McpSandbox {
  private readonly connections: McpConnection[];
  private readonly entries = new Map<string, ToolEntry>();
  readonly tools: RockoMcpTool[];

  constructor(connections: McpConnection[]) {
    this.connections = connections;
    this.tools = connections.flatMap((connection) => connection.tools).slice(0, MAX_TOOLS);
    for (const connection of connections) {
      for (const tool of connection.tools) {
        if (!this.entries.has(tool.wireName)) {
          this.entries.set(tool.wireName, { connection, tool });
        }
      }
    }
  }

  has(wireName: string): boolean {
    return this.entries.has(wireName);
  }

  async call(
    wireName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult> {
    const entry = this.entries.get(wireName);
    if (!entry) throw new Error("Unknown MCP tool.");
    const result = await entry.connection.client.callTool(
      { name: entry.tool.name, arguments: args },
      undefined,
      { timeout: CALL_TIMEOUT_MS, signal },
    );
    return {
      text: resultText(result),
      isError: (result as { isError?: unknown }).isError === true,
    };
  }

  async close(): Promise<void> {
    await Promise.all(
      this.connections.map((connection) =>
        connection.client.close().catch(() => {}),
      ),
    );
  }
}

export async function openMcpSandbox(
  log: (line: string) => void,
  signal?: AbortSignal,
  configs: McpServerConfig[] = configuredMcpServers(),
): Promise<McpSandbox | null> {
  if (configs.length === 0) return null;

  const configuredOrigins = new Set(
    configs.map((config) => new URL(config.url).origin),
  );
  const fetchImpl = sandboxFetch(configuredOrigins);
  const connections = await Promise.all(
    configs.map(async (config, index): Promise<McpConnection | null> => {
      log(`$ mcp connect ${config.name} ${new URL(config.url).hostname}`);
      const url = new URL(config.url);
      const requestInit = config.headers ? { headers: config.headers } : undefined;
      const transports = [
        new StreamableHTTPClientTransport(url, { requestInit, fetch: fetchImpl }),
        new SSEClientTransport(url, { requestInit, fetch: fetchImpl }),
      ];
      let lastError: unknown = null;
      for (const [transportIndex, transport] of transports.entries()) {
        const client = new Client({ name: "rocko", version: "1.0.0" });
        try {
          await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS, signal });
          const listed = await client.listTools(undefined, {
            timeout: CONNECT_TIMEOUT_MS,
            signal,
          });
          const tools = listed.tools
            .filter(
              (tool): tool is typeof tool & { name: string } =>
                typeof tool.name === "string" && tool.name.trim().length > 0,
            )
            .slice(0, MAX_TOOLS)
            .map((tool) => ({
              wireName: wireName(index, tool.name),
              server: config.name,
              name: tool.name,
              description: `MCP tool ${config.name}.${tool.name}. ${
                typeof tool.description === "string" ? tool.description : ""
              }`.trim(),
              inputSchema:
                tool.inputSchema && typeof tool.inputSchema === "object"
                  ? (tool.inputSchema as Record<string, unknown>)
                  : { type: "object", properties: {} },
              ...(tool.annotations &&
              typeof tool.annotations === "object" &&
              (tool.annotations.readOnlyHint !== undefined ||
                tool.annotations.destructiveHint !== undefined ||
                tool.annotations.openWorldHint !== undefined)
                ? {
                    annotations: {
                      ...(tool.annotations.readOnlyHint !== undefined
                        ? { readOnly: tool.annotations.readOnlyHint === true }
                        : {}),
                      ...(tool.annotations.destructiveHint !== undefined
                        ? { destructive: tool.annotations.destructiveHint === true }
                        : {}),
                      ...(tool.annotations.openWorldHint !== undefined
                        ? { openWorld: tool.annotations.openWorldHint === true }
                        : {}),
                    },
                  }
                : {}),
            }));
          log(
            `✓ ${config.name} connected${transportIndex > 0 ? " (SSE)" : ""} · ${tools.length} ${
              tools.length === 1 ? "tool" : "tools"
            }`,
          );
          return { server: config.name, client, tools };
        } catch (error) {
          lastError = error;
          log(
            `↻ ${config.name} ${transportIndex === 0 ? "streamable HTTP" : "SSE"} failed · ${errorText(
              error,
            )}`,
          );
          await client.close().catch(() => {});
        }
      }
      log(`✗ ${config.name} failed · ${errorText(lastError)}`);
      return null;
    }),
  );

  const open = connections.filter(
    (connection): connection is McpConnection => connection !== null,
  );
  if (open.length === 0) return null;
  return new McpSandbox(open);
}

let cachedSandbox: { sandbox: McpSandbox; expires: number } | null = null;
let pendingSandbox: Promise<McpSandbox | null> | null = null;

const userSandboxes = new Map<
  string,
  { sandbox: McpSandbox; expires: number; key: string }
>();
const pendingUserSandboxes = new Map<string, Promise<McpSandbox | null>>();

function configKey(configs: McpServerConfig[]): string {
  return JSON.stringify(
    configs.map((config) => ({
      name: config.name,
      url: config.url,
      headers: config.headers ?? {},
    })),
  );
}

/**
 * Per-user MCP connections (the servers a user added in Account → MCP).
 * Cached for the same window as the shared connection so follow-up turns do
 * not pay the handshake again, and keyed by the selected configs so changing
 * or disabling a server opens a fresh connection.
 */
export async function getUserMcpSandbox(
  owner: string,
  configs: McpServerConfig[],
  log: (line: string) => void,
  signal?: AbortSignal,
): Promise<McpSandbox | null> {
  if (configs.length === 0) return null;
  const key = configKey(configs);
  const cacheId = `${owner}:${key}`;
  const cached = userSandboxes.get(cacheId);
  if (cached && cached.expires > Date.now()) {
    log(`$ mcp ready · ${cached.sandbox.tools.length} tools`);
    return cached.sandbox;
  }
  if (cached) {
    userSandboxes.delete(cacheId);
    void cached.sandbox.close();
  }
  const pending = pendingUserSandboxes.get(cacheId);
  if (pending) return pending;
  const promise = openMcpSandbox(log, signal, configs)
    .then((sandbox) => {
      if (!sandbox) return null;
      const entry = { sandbox, expires: Date.now() + SANDBOX_CACHE_TTL_MS, key };
      userSandboxes.set(cacheId, entry);
      const timer = setTimeout(() => {
        if (userSandboxes.get(cacheId) === entry) {
          userSandboxes.delete(cacheId);
          void sandbox.close();
        }
      }, SANDBOX_CACHE_TTL_MS);
      timer.unref?.();
      return sandbox;
    })
    .finally(() => {
      pendingUserSandboxes.delete(cacheId);
    });
  pendingUserSandboxes.set(cacheId, promise);
  return promise;
}

function cacheSandbox(sandbox: McpSandbox): McpSandbox {
  const entry = { sandbox, expires: Date.now() + SANDBOX_CACHE_TTL_MS };
  cachedSandbox = entry;
  const timer = setTimeout(() => {
    if (cachedSandbox === entry) {
      cachedSandbox = null;
      void sandbox.close();
    }
  }, SANDBOX_CACHE_TTL_MS);
  timer.unref?.();
  return sandbox;
}

function openAndCache(
  log: (line: string) => void,
  signal?: AbortSignal,
): Promise<McpSandbox | null> {
  let pending: Promise<McpSandbox | null>;
  pending = openMcpSandbox(log, signal)
    .then((sandbox) => (sandbox ? cacheSandbox(sandbox) : null))
    .finally(() => {
      if (pendingSandbox === pending) pendingSandbox = null;
    });
  pendingSandbox = pending;
  return pending;
}

export async function warmMcpSandbox(
  log: (line: string) => void = () => {},
): Promise<McpSandbox | null> {
  if (cachedSandbox && cachedSandbox.expires > Date.now()) {
    return cachedSandbox.sandbox;
  }
  if (pendingSandbox) return pendingSandbox;
  return openAndCache(log);
}

export async function getMcpSandbox(
  log: (line: string) => void,
  signal?: AbortSignal,
): Promise<McpSandbox | null> {
  if (cachedSandbox && cachedSandbox.expires > Date.now()) {
    log(`$ mcp ready · ${cachedSandbox.sandbox.tools.length} tools`);
    return cachedSandbox.sandbox;
  }
  if (cachedSandbox) {
    const stale = cachedSandbox.sandbox;
    cachedSandbox = null;
    void stale.close();
  }

  if (pendingSandbox) {
    log("$ mcp connecting");
    return pendingSandbox;
  }
  return openAndCache(log, signal);
}

export function cachedMcpSandbox(): McpSandbox | null {
  if (cachedSandbox && cachedSandbox.expires > Date.now()) {
    return cachedSandbox.sandbox;
  }
  return null;
}
