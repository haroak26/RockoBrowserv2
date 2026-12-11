import { randomUUID } from "node:crypto";
import type { UserMcpServerConfig, UserUiPreferences } from "@shared/schema";
import { storage } from "../../storage";
import type { McpServerConfig } from "./client";
import { openMcpSandbox } from "./client";

export const MAX_USER_MCP_SERVERS = 4;
const MAX_NAME = 60;
const MAX_URL = 1_000;
const MAX_HEADERS = 10;

export interface UserMcpServerInput {
  name?: unknown;
  url?: unknown;
  headers?: unknown;
  enabled?: unknown;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeMcpHeaders(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([key, header]) => [key.trim().slice(0, 80), header.trim().slice(0, 2_000)] as const)
    .filter(([key, header]) => key.length > 0 && header.length > 0)
    .slice(0, MAX_HEADERS);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function normalizeMcpServerUrl(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  url.hash = "";
  return url.toString().slice(0, MAX_URL);
}

export function normalizeMcpServerName(value: unknown, url: string): string {
  const name = text(value).slice(0, MAX_NAME);
  if (name) return name;
  try {
    return new URL(url).hostname.replace(/^www\./, "").slice(0, MAX_NAME);
  } catch {
    return "MCP server";
  }
}

function readServers(user: { uiPreferences?: UserUiPreferences } | null | undefined): UserMcpServerConfig[] {
  const list = user?.uiPreferences?.mcpServers;
  return Array.isArray(list) ? list.filter((entry) => Boolean(entry?.id && entry?.url)) : [];
}

export async function listUserMcpServers(userId: string): Promise<UserMcpServerConfig[]> {
  const user = await storage.getUserById(userId);
  return readServers(user);
}

export async function persistUserMcpServers(
  userId: string,
  servers: UserMcpServerConfig[],
): Promise<UserMcpServerConfig[]> {
  const user = await storage.getUserById(userId);
  if (!user) throw new Error("User not found");
  const next: UserUiPreferences = {
    ...(user.uiPreferences ?? {}),
    mcpServers: servers.slice(0, MAX_USER_MCP_SERVERS),
  };
  await storage.updateUser(userId, { uiPreferences: next });
  return next.mcpServers ?? [];
}

export async function createUserMcpServer(
  userId: string,
  input: UserMcpServerInput,
): Promise<UserMcpServerConfig> {
  const servers = await listUserMcpServers(userId);
  if (servers.length >= MAX_USER_MCP_SERVERS) {
    throw new Error(`You can connect up to ${MAX_USER_MCP_SERVERS} MCP servers.`);
  }
  const url = normalizeMcpServerUrl(input.url);
  if (!url) throw new Error("Enter a valid http(s) MCP server URL.");
  const now = new Date().toISOString();
  const headers = normalizeMcpHeaders(input.headers);
  const server: UserMcpServerConfig = {
    id: randomUUID(),
    name: normalizeMcpServerName(input.name, url),
    url,
    ...(headers ? { headers } : {}),
    enabled: input.enabled === false ? false : true,
    createdAt: now,
    updatedAt: now,
  };
  await persistUserMcpServers(userId, [...servers, server]);
  return server;
}

export async function updateUserMcpServer(
  userId: string,
  id: string,
  input: UserMcpServerInput,
): Promise<UserMcpServerConfig> {
  const servers = await listUserMcpServers(userId);
  const index = servers.findIndex((server) => server.id === id);
  if (index < 0) throw new Error("MCP server not found.");
  const current = servers[index];
  if (!current) throw new Error("MCP server not found.");
  const url = input.url === undefined ? current.url : normalizeMcpServerUrl(input.url);
  if (!url) throw new Error("Enter a valid http(s) MCP server URL.");
  const headers =
    input.headers === undefined ? current.headers : normalizeMcpHeaders(input.headers);
  const next: UserMcpServerConfig = {
    ...current,
    url,
    name: input.name === undefined ? current.name : normalizeMcpServerName(input.name, url),
    ...(headers ? { headers } : {}),
    enabled: typeof input.enabled === "boolean" ? input.enabled : current.enabled,
    updatedAt: new Date().toISOString(),
  };
  servers[index] = next;
  await persistUserMcpServers(userId, servers);
  return next;
}

export async function deleteUserMcpServer(userId: string, id: string): Promise<void> {
  const servers = await listUserMcpServers(userId);
  const next = servers.filter((server) => server.id !== id);
  if (next.length === servers.length) throw new Error("MCP server not found.");
  await persistUserMcpServers(userId, next);
}

export function toMcpConfig(server: UserMcpServerConfig): McpServerConfig {
  return {
    name: server.name,
    url: server.url,
    ...(server.headers ? { headers: server.headers } : {}),
  };
}

export function enabledMcpConfigs(
  user: { uiPreferences?: UserUiPreferences } | null | undefined,
): McpServerConfig[] {
  return enabledUserMcpServers(user).map(toMcpConfig);
}

export function enabledUserMcpServers(
  user: { uiPreferences?: UserUiPreferences } | null | undefined,
): UserMcpServerConfig[] {
  return readServers(user)
    .filter((server) => server.enabled)
    .slice(0, MAX_USER_MCP_SERVERS);
}

export async function testUserMcpServer(
  userId: string,
  id: string,
  signal?: AbortSignal,
): Promise<{ tools: string[]; latencyMs: number }> {
  const servers = await listUserMcpServers(userId);
  const server = servers.find((entry) => entry.id === id);
  if (!server) throw new Error("MCP server not found.");
  const startedAt = Date.now();
  const logs: string[] = [];
  const sandbox = await openMcpSandbox(
    (line) => logs.push(line),
    signal,
    [toMcpConfig(server)],
  );
  if (!sandbox) {
    throw new Error(logs.join(" · ").slice(0, 300) || "Could not connect to this MCP server.");
  }
  try {
    return {
      tools: sandbox.tools.map((tool) => tool.name),
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    await sandbox.close().catch(() => {});
  }
}
