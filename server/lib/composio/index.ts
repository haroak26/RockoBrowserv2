import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { UserMcpServerConfig } from "@shared/schema";

const DEFAULT_API_BASE = "https://backend.composio.dev/api/v3.1";
const CONNECT_MCP_URL = "https://connect.composio.dev/mcp";
const REQUEST_TIMEOUT_MS = 20_000;
const CONNECTION_CACHE_TTL_MS = 5 * 60_000;
const AUTH_CONFIG_TTL_MS = 30 * 60_000;
const SESSION_TTL_MS = 25 * 60_000;

export interface ComposioToolkit {
  id: string;
  name: string;
  description: string;
  category: string;
  logo: string;
  auth?: "oauth" | "none";
}

export interface ComposioConnection {
  toolkit: string;
  status: string;
  accountId: string;
  alias: string | null;
}

export const COMPOSIO_TOOLKITS: ComposioToolkit[] = [
  {
    id: "gmail",
    name: "Gmail",
    description: "Read threads, summarize the inbox and draft replies without leaving the chat.",
    category: "Google Workspace",
    logo: "/connectors/gmail.svg",
  },
  {
    id: "googledrive",
    name: "Google Drive",
    description: "Find, read and cite docs, sheets and slides from your drive.",
    category: "Google Workspace",
    logo: "/connectors/googledrive.svg",
  },
  {
    id: "googleslides",
    name: "Google Slides",
    description: "Open, update and share decks in your Google account.",
    category: "Google Workspace",
    logo: "/connectors/googleslides.svg",
  },
  {
    id: "magicslides",
    name: "MagicSlides",
    description: "Generate an editable slide deck from your content and return an editor link.",
    category: "Design",
    logo: "/connectors/magicslides.svg",
  },
  {
    id: "googlecalendar",
    name: "Google Calendar",
    description: "Check availability, list events and plan work around your schedule.",
    category: "Google Workspace",
    logo: "/connectors/googlecalendar.svg",
  },
  {
    id: "googletasks",
    name: "Google Tasks",
    description: "Create, complete and review tasks across your task lists.",
    category: "Google Workspace",
    logo: "/connectors/googletasks.svg",
  },
  {
    id: "google_maps",
    name: "Google Maps",
    description: "Look up places, directions and travel times.",
    category: "Google Workspace",
    logo: "/connectors/google-maps.svg",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search pages and databases across your team workspace.",
    category: "Files",
    logo: "/connectors/notion.svg",
  },
  {
    id: "slack",
    name: "Slack",
    description: "Read channels and catch up on the conversations you missed.",
    category: "Communication",
    logo: "/connectors/slack.svg",
  },
  {
    id: "github",
    name: "GitHub",
    description: "Read repositories, issues and pull requests in context.",
    category: "Developer",
    logo: "/connectors/github.svg",
  },
  {
    id: "figma",
    name: "Figma",
    description: "Inspect files, frames and the latest design changes.",
    category: "Design",
    logo: "/connectors/figma.svg",
  },
  {
    id: "reddit",
    name: "Reddit",
    description: "Browse subreddits, read threads and create posts.",
    category: "Social media",
    logo: "/connectors/reddit.svg",
  },
  {
    id: "hackernews",
    name: "Hacker News",
    description: "Follow top stories and discussions from Y Combinator's Hacker News.",
    category: "Social media",
    logo: "/connectors/hackernews.svg",
    auth: "none",
  },
];

const NO_AUTH_TOOLKITS = new Set(["hackernews"]);

const TOOLKIT_BY_ID = new Map(COMPOSIO_TOOLKITS.map((toolkit) => [toolkit.id, toolkit]));

interface ConnectedAccountItem {
  id?: unknown;
  toolkit?: { slug?: unknown };
  status?: unknown;
  alias?: unknown;
  is_disabled?: unknown;
}

interface AuthConfigItem {
  id?: unknown;
  status?: unknown;
}

interface ConnectorCacheEntry {
  toolkits: string[];
  expires: number;
}

interface SessionCacheEntry {
  server: UserMcpServerConfig;
  expires: number;
}

const connectionCache = new Map<string, ConnectorCacheEntry>();
const authConfigCache = new Map<string, { id: string; expires: number }>();
const sessionCache = new Map<string, SessionCacheEntry>();

function clearUserSessions(userId: string): void {
  const prefix = `${userId}:`;
  for (const key of sessionCache.keys()) {
    if (key.startsWith(prefix)) sessionCache.delete(key);
  }
}

function apiKey(): string {
  return process.env.COMPOSIO_API_KEY?.trim() ?? "";
}

export type ComposioMode = "project" | "consumer";

export function isComposioConfigured(): boolean {
  return apiKey().length > 0;
}

/**
 * Project keys use the REST app API and per-user sessions. Consumer keys
 * (`ck_...`) are the Composio Connect MCP credential and share one Composio
 * account across the workspace.
 */
export function composioMode(): ComposioMode | null {
  const key = apiKey();
  if (!key) return null;
  return key.startsWith("ck_") ? "consumer" : "project";
}

export function isComposioToolkit(id: string): boolean {
  return TOOLKIT_BY_ID.has(id);
}

export function composioToolkit(id: string): ComposioToolkit | undefined {
  return TOOLKIT_BY_ID.get(id);
}

function normalizedAppName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Match a requested app name against the user's connected Composio toolkits. */
export function composioAppMatches(name: string, toolkits: string[]): boolean {
  const wanted = normalizedAppName(name);
  if (wanted.length < 2) return false;
  return toolkits.some((id) => {
    const info = composioToolkit(id);
    return [id, info?.name ?? ""].some((candidate) => {
      const normalized = normalizedAppName(candidate);
      if (normalized.length < 2) return false;
      return (
        normalized === wanted ||
        normalized.includes(wanted) ||
        wanted.includes(normalized)
      );
    });
  });
}

export function resetComposioCachesForTests(): void {
  connectionCache.clear();
  authConfigCache.clear();
  sessionCache.clear();
}

function apiBase(): string {
  return (process.env.COMPOSIO_API_BASE?.trim() || DEFAULT_API_BASE).replace(/\/+$/, "");
}

function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const error = record.error;
    if (error && typeof error === "object") {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === "string" && message.trim()) return message.trim();
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
  }
  return fallback;
}

async function composioRequest<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const key = apiKey();
  if (!key) throw new Error("Composio is not configured.");
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const response = await fetch(`${apiBase()}${path}`, {
    method: init.method ?? "GET",
    headers: {
      "x-api-key": key,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal,
  });
  const text = await response.text();
  let body: unknown = null;
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    throw new Error(errorMessage(body, `Composio request failed (${response.status}).`));
  }
  return body as T;
}

function supportedToolkitList(): string[] {
  return COMPOSIO_TOOLKITS.map((toolkit) => toolkit.id);
}

function activeToolkitsFrom(items: ConnectedAccountItem[]): string[] {
  const found = new Set<string>();
  for (const item of items) {
    const slug = typeof item.toolkit?.slug === "string" ? item.toolkit.slug : "";
    if (!slug || !TOOLKIT_BY_ID.has(slug)) continue;
    if (item.is_disabled === true) continue;
    if (item.status !== "ACTIVE") continue;
    found.add(slug);
  }
  return [...found];
}

async function listConnectedAccountItems(
  userId: string,
  signal?: AbortSignal,
): Promise<ConnectedAccountItem[]> {
  const body = await composioRequest<{ items?: ConnectedAccountItem[] }>(
    `/connected_accounts?user_ids=${encodeURIComponent(userId)}&limit=200`,
    { signal },
  );
  return Array.isArray(body.items) ? body.items : [];
}

function toolkitOf(item: ConnectedAccountItem): string {
  return typeof item.toolkit?.slug === "string" ? item.toolkit.slug : "";
}

interface ConnectAccount {
  id?: unknown;
  status?: unknown;
  alias?: unknown;
}

interface ConnectToolkitResult {
  toolkit?: unknown;
  status?: unknown;
  redirect_url?: unknown;
  error_message?: unknown;
  message?: unknown;
  accounts?: unknown;
}

interface ConnectToolEnvelope {
  successful?: boolean;
  error?: string | null;
  data?: {
    results?: Record<string, ConnectToolkitResult>;
  };
}

function accountStatus(value: unknown): string {
  return typeof value === "string" ? value.toUpperCase() : "";
}

function connectAccounts(result: ConnectToolkitResult | undefined): ConnectAccount[] {
  return Array.isArray(result?.accounts)
    ? (result.accounts as ConnectAccount[]).filter(
        (account) => account && typeof account === "object",
      )
    : [];
}

async function callConnectTool(
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ConnectToolEnvelope> {
  const key = apiKey();
  if (!key) throw new Error("Composio is not configured.");
  const timeout = AbortSignal.timeout(25_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const client = new Client({ name: "rocko", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(CONNECT_MCP_URL), {
    requestInit: { headers: { "x-consumer-api-key": key } },
  });
  try {
    await client.connect(transport, { timeout: 15_000, signal: combined });
    const result = await client.callTool(
      { name, arguments: args },
      undefined,
      { timeout: 30_000, signal: combined },
    );
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content.find(
      (item): item is { type: "text"; text: string } =>
        item?.type === "text" && typeof item.text === "string",
    )?.text;
    if (!text) throw new Error("Composio returned an empty response.");
    const parsed = JSON.parse(text) as ConnectToolEnvelope;
    if (result.isError === true || parsed.successful === false) {
      throw new Error(parsed.error || "Composio rejected the request.");
    }
    return parsed;
  } finally {
    await client.close().catch(() => {});
  }
}

async function connectConnections(
  toolkits: string[],
  signal?: AbortSignal,
): Promise<ComposioConnection[]> {
  const envelope = await callConnectTool(
    "COMPOSIO_MANAGE_CONNECTIONS",
    { toolkits: toolkits.map((name) => ({ name, action: "list" })) },
    signal,
  );
  const results = envelope.data?.results ?? {};
  const connections: ComposioConnection[] = [];
  for (const slug of toolkits) {
    const result = results[slug];
    for (const account of connectAccounts(result)) {
      if (accountStatus(account.status) !== "ACTIVE") continue;
      const id = typeof account.id === "string" ? account.id : "";
      if (!id) continue;
      connections.push({
        toolkit: slug,
        status: "ACTIVE",
        accountId: id,
        alias: typeof account.alias === "string" ? account.alias : null,
      });
    }
  }
  return connections;
}

export async function composioConnections(
  userId: string,
  signal?: AbortSignal,
): Promise<ComposioConnection[]> {
  if (!isComposioConfigured()) return [];
  if (composioMode() === "consumer") {
    return withNoAuthConnections(await connectConnections(supportedToolkitList(), signal));
  }
  const items = await listConnectedAccountItems(userId, signal);
  const connections = items
    .filter((item) => {
      const slug = typeof item.toolkit?.slug === "string" ? item.toolkit.slug : "";
      return Boolean(slug && TOOLKIT_BY_ID.has(slug) && item.status === "ACTIVE" && item.is_disabled !== true);
    })
    .map((item) => ({
      toolkit: String(item.toolkit?.slug),
      status: String(item.status ?? "ACTIVE"),
      accountId: String(item.id ?? ""),
      alias: typeof item.alias === "string" ? item.alias : null,
    }))
    .filter((connection) => connection.accountId.length > 0);
  return withNoAuthConnections(connections);
}

function withNoAuthConnections(connections: ComposioConnection[]): ComposioConnection[] {
  const seen = new Set(connections.map((connection) => connection.toolkit));
  for (const id of NO_AUTH_TOOLKITS) {
    if (!seen.has(id)) {
      connections.push({
        toolkit: id,
        status: "ACTIVE",
        accountId: `${id}:no-auth`,
        alias: null,
      });
    }
  }
  return connections;
}

/**
 * The toolkits the signed-in user has actively connected. Cached briefly so a
 * burst of chat turns does not call Composio on every message.
 */
export async function composioConnectedToolkits(
  userId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  if (!isComposioConfigured()) return [];
  const cacheId = composioMode() === "consumer" ? "consumer" : userId;
  const cached = connectionCache.get(cacheId);
  if (cached && cached.expires > Date.now()) return cached.toolkits;
  const toolkits =
    composioMode() === "consumer"
      ? [...new Set((await connectConnections(supportedToolkitList(), signal)).map((entry) => entry.toolkit))]
      : activeToolkitsFrom(await listConnectedAccountItems(userId, signal));
  for (const id of NO_AUTH_TOOLKITS) {
    if (!toolkits.includes(id)) toolkits.push(id);
  }
  connectionCache.set(cacheId, {
    toolkits,
    expires: Date.now() + CONNECTION_CACHE_TTL_MS,
  });
  return toolkits;
}

async function authConfigForToolkit(
  toolkit: ComposioToolkit,
  signal?: AbortSignal,
): Promise<string> {
  const cached = authConfigCache.get(toolkit.id);
  if (cached && cached.expires > Date.now()) return cached.id;

  const body = await composioRequest<{ items?: AuthConfigItem[] }>(
    `/auth_configs?toolkit_slug=${encodeURIComponent(toolkit.id)}&is_composio_managed=true&limit=200`,
    { signal },
  );
  const existing = (Array.isArray(body.items) ? body.items : []).find(
    (item) => typeof item.id === "string" && item.id.length > 0 && item.status !== "DISABLED",
  );
  let id = existing && typeof existing.id === "string" ? existing.id : "";

  if (!id) {
    const created = await composioRequest<{ id?: unknown; auth_config?: { id?: unknown } }>(
      "/auth_configs",
      {
        method: "POST",
        body: {
          toolkit: { slug: toolkit.id },
          auth_config: {
            type: "use_composio_managed_auth",
            name: `Rocko ${toolkit.name}`,
          },
        },
        signal,
      },
    );
    const createdId = created.auth_config?.id ?? created.id;
    id = typeof createdId === "string" ? createdId : "";
  }

  if (!id) throw new Error(`Could not prepare ${toolkit.name} authentication.`);
  authConfigCache.set(toolkit.id, { id, expires: Date.now() + AUTH_CONFIG_TTL_MS });
  return id;
}

export interface ComposioConnectLink {
  redirectUrl: string;
  connectedAccountId: string | null;
  /** True when Composio needs the user to finish provider setup first. */
  setup?: boolean;
}

export async function startComposioConnection(
  userId: string,
  toolkitId: string,
  callbackUrl: string,
  signal?: AbortSignal,
): Promise<ComposioConnectLink> {
  const toolkit = TOOLKIT_BY_ID.get(toolkitId);
  if (!toolkit) throw new Error("Unsupported connector.");
  if (toolkit.auth === "none") {
    throw new Error(`${toolkit.name} does not need a connection.`);
  }
  if (!isComposioConfigured()) throw new Error("Composio is not configured.");
  if (composioMode() === "consumer") {
    const envelope = await callConnectTool(
      "COMPOSIO_MANAGE_CONNECTIONS",
      { toolkits: [{ name: toolkit.id, action: "add" }] },
      signal,
    );
    const result = envelope.data?.results?.[toolkit.id];
    const redirectUrl =
      typeof result?.redirect_url === "string" ? result.redirect_url : "";
    if (redirectUrl) {
      connectionCache.delete("consumer");
      return {
        redirectUrl,
        connectedAccountId:
          connectAccounts(result)
            .map((account) => (typeof account.id === "string" ? account.id : ""))
            .find(Boolean) ?? null,
      };
    }
    const errorMessage =
      typeof result?.error_message === "string"
        ? result.error_message
        : typeof result?.message === "string"
          ? result.message
          : "";
    const setupMatch = errorMessage.match(/https:\/\/[^\s)\]]+/);
    if (setupMatch) {
      try {
        const setupUrl = new URL(setupMatch[0]);
        if (setupUrl.protocol === "https:" && setupUrl.hostname.endsWith("composio.dev")) {
          connectionCache.delete("consumer");
          return {
            redirectUrl: setupUrl.toString(),
            connectedAccountId: null,
            setup: true,
          };
        }
      } catch {
        // Fall through to the provider error below.
      }
    }
    throw new Error(
      errorMessage.trim() || "Composio did not return a connection link.",
    );
  }
  const authConfigId = await authConfigForToolkit(toolkit, signal);
  const body = await composioRequest<{
    redirect_url?: unknown;
    connected_account_id?: unknown;
  }>("/connected_accounts/link", {
    method: "POST",
    body: {
      auth_config_id: authConfigId,
      user_id: userId,
      callback_url: callbackUrl,
    },
    signal,
  });
  const redirectUrl = typeof body.redirect_url === "string" ? body.redirect_url : "";
  if (!redirectUrl) throw new Error("Composio did not return a connection link.");
  connectionCache.delete(userId);
  clearUserSessions(userId);
  return {
    redirectUrl,
    connectedAccountId:
      typeof body.connected_account_id === "string" ? body.connected_account_id : null,
  };
}

export async function disconnectComposioToolkit(
  userId: string,
  toolkitId: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!TOOLKIT_BY_ID.has(toolkitId)) throw new Error("Unsupported connector.");
  if (NO_AUTH_TOOLKITS.has(toolkitId)) return;
  if (!isComposioConfigured()) return;
  if (composioMode() === "consumer") {
    const listed = await callConnectTool(
      "COMPOSIO_MANAGE_CONNECTIONS",
      { toolkits: [{ name: toolkitId, action: "list" }] },
      signal,
    );
    const accounts = connectAccounts(listed.data?.results?.[toolkitId]);
    const removals = accounts
      .map((account) => (typeof account.id === "string" ? account.id : ""))
      .filter(Boolean)
      .map((accountId) => ({
        name: toolkitId,
        action: "remove",
        account_id: accountId,
      }));
    if (removals.length > 0) {
      await callConnectTool(
        "COMPOSIO_MANAGE_CONNECTIONS",
        { toolkits: removals },
        signal,
      );
    }
    connectionCache.delete("consumer");
    return;
  }
  const items = await listConnectedAccountItems(userId, signal);
  const ids = items
    .filter((item) => toolkitOf(item) === toolkitId)
    .map((item) => (typeof item.id === "string" ? item.id : ""))
    .filter((id) => id.length > 0);
  await Promise.all(
    ids.map((id) =>
      composioRequest(`/connected_accounts/${encodeURIComponent(id)}`, {
        method: "DELETE",
        signal,
      }).catch(() => undefined),
    ),
  );
  connectionCache.delete(userId);
  clearUserSessions(userId);
}

/**
 * Build a hosted Composio MCP session for the user's connected toolkits. Rocko
 * mounts it beside the user's own MCP servers, so app tools are available in
 * the normal tool loop with no provider-specific code in the engine.
 */
export async function composioConnectorServer(
  userId: string,
  toolkits: string[],
  signal?: AbortSignal,
): Promise<UserMcpServerConfig | null> {
  if (!isComposioConfigured()) return null;
  const enabled = toolkits.filter((id) => TOOLKIT_BY_ID.has(id)).sort();
  if (enabled.length === 0) return null;
  if (composioMode() === "consumer") {
    const now = new Date().toISOString();
    return {
      id: "composio:connect",
      name: "Composio apps",
      url: CONNECT_MCP_URL,
      headers: { "x-consumer-api-key": apiKey() },
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
  }
  const cacheKey = `${userId}:${enabled.join(",")}`;
  const cached = sessionCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.server;

  const body = await composioRequest<{ mcp?: { url?: unknown; headers?: unknown } }>(
    "/tool_router/session",
    {
      method: "POST",
      body: {
        user_id: userId,
        toolkits: { enable: enabled },
      },
      signal,
    },
  );
  const url = typeof body.mcp?.url === "string" ? body.mcp.url : "";
  if (!url) return null;
  const headers =
    body.mcp?.headers && typeof body.mcp.headers === "object" && !Array.isArray(body.mcp.headers)
      ? Object.fromEntries(
          Object.entries(body.mcp.headers as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : { "x-api-key": apiKey() };
  const now = new Date().toISOString();
  const server: UserMcpServerConfig = {
    id: `composio:${enabled.join(",")}`,
    name: "Composio apps",
    url,
    headers,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  sessionCache.set(cacheKey, { server, expires: Date.now() + SESSION_TTL_MS });
  return server;
}

const APP_HINT =
  /\b(?:gmail|e-?mails?|inbox|mail|drafts?|unread|messages?|reply|threads?|google\s*drive|googledrive|drive|docs?|documents?|sheets?|spreadsheets?|slides?|decks?|presentations?|pptx|powerpoint|keynote|calendar|events?|meetings?|schedule|attendees?|tasks?|to-?dos?|remind(?:er|ers)?|maps?|directions?|routes?|places?|nearby|notion|slack|github|repos?|repositories|pull\s*requests?|issues?|figma|reddit|subreddits?|hacker\s*news)\b/i;

export function mentionsComposioApp(message: string): boolean {
  return APP_HINT.test(message);
}

const REQUIREMENT_HINTS: Array<{ id: string; pattern: RegExp }> = [
  {
    id: "gmail",
    pattern:
      /\b(?:gmail|inbox|unread|mailbox|my\s+(?:e-?mails?|mail)|read\s+(?:my\s+|the\s+)?(?:e-?mail|mail)|check\s+(?:my\s+|the\s+)?(?:e-?mail|inbox)|e-?mails?\s+threads?|latest\s+e-?mails?|e-?mails?|repl(?:y|ied|ies)|forward(?:ed)?|respond(?:ed|ing)?|responses?)\b/i,
  },
  {
    id: "googledrive",
    pattern:
      /\b(?:google\s*drive|googledrive|my\s+drive|google\s*docs?|google\s*sheets?|drive\s+(?:files?|folders?|docs?|sheets?)|spreadsheets?)\b/i,
  },
  {
    id: "magicslides",
    pattern:
      /\b(?:(?:create|make|generate|build|design|prepare|draft|turn\s+.+?\s+into)\s+(?:a\s+|an\s+|the\s+|me\s+)?(?:slides?|slide\s*deck|deck|presentation|pptx|powerpoint|keynote)|(?:slide\s*deck|pptx|powerpoint|keynote))\b/i,
  },
  {
    id: "googleslides",
    pattern: /\bgoogle\s*slides?\b/i,
  },
  {
    id: "googlecalendar",
    pattern:
      /\b(?:google\s*calendar|my\s+(?:calendar|schedule|events?|meetings?)|(?:what|which|any)\s+(?:events?|meetings?)|calendar\s+(?:events?|invites?|meetings?)|rsvp|guests?|attendees?|(?:check|read|list|find|get|add|create|update|delete|cancel|remove|move|schedule|book|invite|send|email|forward|reply)\b[^.!?\n]{0,48}\b(?:calendar|events?|meetings?|schedule|attendees?))\b/i,
  },
  {
    id: "googletasks",
    pattern:
      /\b(?:google\s*tasks?|task\s*lists?|to-?dos?|remind\s+me|set\s+(?:a\s+)?reminder|add\s+(?:a\s+)?reminder|create\s+(?:a\s+)?reminder|(?:add|create|make|complete|update|delete|remind)\b[^.!?\n]{0,36}\btasks?\b)/i,
  },
  { id: "google_maps", pattern: /\b(?:google\s*maps?|directions?|routes?|nearby|places?)\b/i },
  { id: "notion", pattern: /\bnotion\b/i },
  { id: "slack", pattern: /\bslack\b/i },
  { id: "github", pattern: /\bgithub\b/i },
  { id: "figma", pattern: /\bfigma\b/i },
  { id: "reddit", pattern: /\b(?:reddit|subreddits?)\b/i },
  { id: "hackernews", pattern: /\bhacker\s*news\b/i },
];

const CONTEXT_HINTS: Array<{ id: string; pattern: RegExp }> = [
  {
    id: "googlecalendar",
    pattern:
      /\b(?:calendar|events?|meetings?|invites?|guests?|attendees?|rsvp|schedule)\b/i,
  },
  {
    id: "gmail",
    pattern: /\b(?:email|e-?mail|gmail|inbox|thread)\b/i,
  },
  { id: "googletasks", pattern: /\b(?:tasks?|to-?dos?|remind(?:er|ers)?)\b/i },
  { id: "slack", pattern: /\bslack\b/i },
  { id: "github", pattern: /\b(?:github|issues?|pull\s*requests?|repos?)\b/i },
  { id: "notion", pattern: /\bnotion\b/i },
  { id: "googledrive", pattern: /\b(?:drive|docs?|documents?|sheets?|spreadsheets?)\b/i },
  {
    id: "magicslides",
    pattern: /\b(?:slides?|decks?|presentations?|pptx|powerpoint|keynote)\b/i,
  },
];

/** Broader app hints for a contextual follow-up, where pronouns carry the app. */
export function detectContextToolkits(message: string): string[] {
  return CONTEXT_HINTS.filter(({ pattern }) => pattern.test(message)).map(
    ({ id }) => id,
  );
}

/** Toolkits a routine or chat request is likely to need. */
export function detectRequiredComposioToolkits(message: string): string[] {
  return REQUIREMENT_HINTS.filter(({ pattern }) => pattern.test(message)).map(
    ({ id }) => id,
  );
}

export function wantsComposioTools(message: string, toolkits: string[]): boolean {
  if (toolkits.length === 0) return false;
  if (APP_HINT.test(message)) return true;
  const lowered = message.toLowerCase();
  return toolkits.some((id) => {
    const toolkit = TOOLKIT_BY_ID.get(id);
    return Boolean(
      toolkit &&
        (lowered.includes(toolkit.name.toLowerCase()) ||
          lowered.includes(toolkit.id.toLowerCase())),
    );
  });
}
