import { createHash, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "../../db";
import { mcpApiKeys, type McpApiKey } from "@shared/schema";
import { decrypt, encrypt } from "../../encryption";
import { ensureMcpSchema } from "./schema";

export const MCP_KEY_PREFIX = "wmcp_";
const DEFAULT_MCP_BASE_URL = "https://mcp.askrocko.com";

export type McpKeyState = {
  generated: boolean;
  key: string | null;
  prefix: string | null;
  url: string | null;
  createdAt: string | null;
  rotatedAt: string | null;
  lastUsedAt: string | null;
};

function mcpBaseUrl(): string {
  return (process.env.MCP_PUBLIC_URL?.trim() || DEFAULT_MCP_BASE_URL).replace(/\/+$/, "");
}

export function mcpUrlForKey(key: string): string {
  return `${mcpBaseUrl()}/mcp?key=${encodeURIComponent(key)}`;
}

export function hashMcpKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function generateKey(): { key: string; keyHash: string; keyPrefix: string } {
  const key = `${MCP_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { key, keyHash: hashMcpKey(key), keyPrefix: key.slice(0, 12) };
}

function toState(record: McpApiKey | null): McpKeyState {
  if (!record) {
    return {
      generated: false,
      key: null,
      prefix: null,
      url: null,
      createdAt: null,
      rotatedAt: null,
      lastUsedAt: null,
    };
  }
  const key = decrypt(record.encryptedKey);
  return {
    generated: true,
    key,
    prefix: record.keyPrefix,
    url: mcpUrlForKey(key),
    createdAt: record.createdAt.toISOString(),
    rotatedAt: record.rotatedAt?.toISOString() ?? null,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
  };
}

export async function getMcpKeyForUser(userId: string): Promise<McpKeyState> {
  await ensureMcpSchema();
  const [record] = await db
    .select()
    .from(mcpApiKeys)
    .where(eq(mcpApiKeys.userId, userId))
    .limit(1);
  return toState(record ?? null);
}

export async function rotateMcpKeyForUser(userId: string): Promise<McpKeyState> {
  await ensureMcpSchema();
  const generated = generateKey();
  const encryptedKey = encrypt(generated.key);
  const now = new Date();
  const [record] = await db
    .insert(mcpApiKeys)
    .values({
      userId,
      keyHash: generated.keyHash,
      keyPrefix: generated.keyPrefix,
      encryptedKey,
      rotatedAt: now,
    })
    .onConflictDoUpdate({
      target: mcpApiKeys.userId,
      set: {
        keyHash: generated.keyHash,
        keyPrefix: generated.keyPrefix,
        encryptedKey,
        rotatedAt: now,
        lastUsedAt: null,
      },
    })
    .returning();
  return toState(record);
}

export async function revokeMcpKeyForUser(userId: string): Promise<void> {
  await ensureMcpSchema();
  await db.delete(mcpApiKeys).where(eq(mcpApiKeys.userId, userId));
}

export async function lookupMcpKey(key: string): Promise<McpApiKey | null> {
  await ensureMcpSchema();
  const [record] = await db
    .select()
    .from(mcpApiKeys)
    .where(eq(mcpApiKeys.keyHash, hashMcpKey(key)))
    .limit(1);
  return record ?? null;
}

export function touchMcpKey(id: string): void {
  void db
    .update(mcpApiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpApiKeys.id, id))
    .catch((error) => console.error("[mcp] last-used update failed:", error));
}
