import { createHash, randomBytes } from "crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import {
  apiKeys,
  subscriptions,
  PLAN_LIMITS,
  type ApiKey,
  type PlanTier,
} from "@shared/schema";

/**
 * Workspace API keys for the public REST API. The full key is shown once at
 * creation; only its SHA-256 hash is stored. Keys are workspace-scoped, carry
 * read/write scopes and always expire.
 */

export const API_KEY_PREFIX = "wmk_";
export const API_KEY_SCOPES = ["read", "write"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const DEFAULT_API_KEY_EXPIRY_DAYS = 90;
export const MAX_API_KEY_EXPIRY_DAYS = 365;

export type ApiKeyState = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  createdByUserId: string | null;
  expired: boolean;
};

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function generateApiKey(): { key: string; keyHash: string; keyPrefix: string } {
  const key = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { key, keyHash: hashApiKey(key), keyPrefix: key.slice(0, 12) };
}

function toState(record: ApiKey): ApiKeyState {
  const now = Date.now();
  return {
    id: record.id,
    name: record.name,
    prefix: record.keyPrefix,
    scopes: record.scopes,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    revokedAt: record.revokedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    createdByUserId: record.createdByUserId,
    expired: Boolean(record.expiresAt && record.expiresAt.getTime() <= now),
  };
}

export async function listApiKeysForWorkspace(workspaceId: string): Promise<ApiKeyState[]> {
  const rows = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt));
  return rows.map(toState);
}

export async function createApiKey(input: {
  workspaceId: string;
  name: string;
  scopes: ApiKeyScope[];
  expiresInDays: number;
  createdByUserId: string | null;
}): Promise<{ key: string; record: ApiKeyState }> {
  const generated = generateApiKey();
  const expiresAt = new Date(
    Date.now() + Math.min(input.expiresInDays, MAX_API_KEY_EXPIRY_DAYS) * 24 * 60 * 60 * 1000,
  );
  const [record] = await db
    .insert(apiKeys)
    .values({
      workspaceId: input.workspaceId,
      name: input.name,
      keyHash: generated.keyHash,
      keyPrefix: generated.keyPrefix,
      scopes: input.scopes,
      createdByUserId: input.createdByUserId,
      expiresAt,
    })
    .returning();
  return { key: generated.key, record: toState(record) };
}

export async function revokeApiKey(workspaceId: string, id: string): Promise<boolean> {
  const [row] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiKeys.id, id),
        eq(apiKeys.workspaceId, workspaceId),
        isNull(apiKeys.revokedAt),
      ),
    )
    .returning({ id: apiKeys.id });
  return Boolean(row);
}

export async function lookupApiKey(key: string): Promise<ApiKey | null> {
  if (!key.startsWith(API_KEY_PREFIX)) return null;
  const [record] = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, hashApiKey(key)))
    .limit(1);
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) return null;
  return record;
}

export function touchApiKey(id: string): void {
  void db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, id))
    .catch((error) => console.error("[api-keys] last-used update failed:", error));
}

export async function getWorkspacePlan(workspaceId: string): Promise<PlanTier> {
  const [row] = await db
    .select({ plan: subscriptions.plan })
    .from(subscriptions)
    .where(eq(subscriptions.projectId, workspaceId))
    .limit(1);
  return (row?.plan as PlanTier) ?? "free";
}

export function planAllowsApiAccess(plan: PlanTier): boolean {
  return PLAN_LIMITS[plan]?.apiAccess === true;
}
