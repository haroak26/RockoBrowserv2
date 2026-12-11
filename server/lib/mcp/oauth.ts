import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "../../db";
import {
  mcpOauthCodes,
  mcpOauthGrants,
  mcpOauthTokens,
} from "@shared/schema";
import {
  isAllowedOAuthRedirectUri,
  isChatGptCimdClientId,
  isKnownOAuthClientId,
  oauthClientLabelFor,
  verifyPkceS256,
} from "./oauth-clients";
import { ensureMcpSchema } from "./schema";

const DEFAULT_CLIENT_ID = "waitimo-chatgpt";
const DEFAULT_SCOPE = "read write";
const CODE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TTL_SECONDS = 60 * 60;
const REFRESH_TTL_SECONDS = 60 * 60 * 24 * 30;

export type OAuthTokenResponse = {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

export type OAuthConnection = {
  id: string;
  clientId: string;
  client: string;
  scope: string;
  createdAt: string;
  lastUsedAt: string | null;
  accessExpiresAt: string;
  refreshExpiresAt: string;
};

export function oauthClientId(): string {
  return process.env.CHATGPT_OAUTH_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID;
}

export function oauthIssuer(): string {
  return (process.env.PUBLIC_URL?.trim() || "https://askrocko.com").replace(/\/+$/, "");
}

export function oauthClientSecret(): string | null {
  const secret = process.env.CHATGPT_OAUTH_CLIENT_SECRET?.trim();
  return secret || null;
}

export function oauthScope(): string {
  return process.env.CHATGPT_OAUTH_SCOPE?.trim() || DEFAULT_SCOPE;
}

export function oauthClientLabel(clientId: string): string {
  return oauthClientLabelFor(clientId, oauthClientId());
}

export function isKnownOAuthClient(clientId: string): boolean {
  return isKnownOAuthClientId(clientId, oauthClientId());
}

export function isPublicOAuthClient(clientId: string): boolean {
  return isChatGptCimdClientId(clientId);
}

export function normalizeOAuthScope(requested: string | undefined): string | null {
  const allowed = new Set(oauthScope().split(/\s+/).filter(Boolean));
  const parts = (requested ?? "").split(/\s+/).filter(Boolean);
  if (parts.length === 0) return oauthScope();
  if (parts.some((part) => !allowed.has(part))) return null;
  return [...new Set(parts)].join(" ");
}

export function isAllowedOAuthRedirect(uri: string): boolean {
  return isAllowedOAuthRedirectUri(
    uri,
    process.env.CHATGPT_OAUTH_REDIRECT_PREFIXES,
    process.env.NODE_ENV !== "production",
  );
}

export function verifyOAuthClient(clientId: string, clientSecret: string): boolean {
  const expectedSecret = oauthClientSecret();
  if (!expectedSecret) return false;
  if (clientId !== oauthClientId()) return false;
  const provided = Buffer.from(clientSecret);
  const expected = Buffer.from(expectedSecret);
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

/**
 * Static clients authenticate with the configured client secret. ChatGPT's
 * client metadata document (CIMD) clients are public and authenticate with
 * PKCE instead.
 */
export function authorizeOAuthClient(clientId: string, clientSecret: string): boolean {
  if (isPublicOAuthClient(clientId)) return clientSecret.length === 0;
  return verifyOAuthClient(clientId, clientSecret);
}

export function hashOAuthValue(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function randomOAuthValue(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export async function createOAuthAuthorizationCode(input: {
  userId: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
}): Promise<string> {
  await ensureMcpSchema();
  const code = randomOAuthValue("wmcp_code_");
  await db.insert(mcpOauthCodes).values({
    codeHash: hashOAuthValue(code),
    userId: input.userId,
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    scope: input.scope,
    codeChallenge: input.codeChallenge ?? null,
    codeChallengeMethod: input.codeChallengeMethod ?? null,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  return code;
}

async function consumeOAuthAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier?: string;
}): Promise<{ userId: string; scope: string } | null> {
  await ensureMcpSchema();
  const codeHash = hashOAuthValue(input.code);
  const [record] = await db
    .select()
    .from(mcpOauthCodes)
    .where(
      and(
        eq(mcpOauthCodes.codeHash, codeHash),
        eq(mcpOauthCodes.clientId, input.clientId),
        eq(mcpOauthCodes.redirectUri, input.redirectUri),
        isNull(mcpOauthCodes.usedAt),
        gt(mcpOauthCodes.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!record) return null;
  if (record.codeChallenge) {
    if (
      record.codeChallengeMethod !== "S256" ||
      !input.codeVerifier ||
      !verifyPkceS256(input.codeVerifier, record.codeChallenge)
    ) {
      return null;
    }
  } else if (isPublicOAuthClient(input.clientId)) {
    return null;
  }
  const [used] = await db
    .update(mcpOauthCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(mcpOauthCodes.id, record.id), isNull(mcpOauthCodes.usedAt)))
    .returning({ id: mcpOauthCodes.id });
  if (!used) return null;
  return { userId: record.userId, scope: record.scope };
}

function tokenResponse(input: {
  accessToken: string;
  refreshToken: string;
  scope: string;
}): OAuthTokenResponse {
  return {
    access_token: input.accessToken,
    token_type: "bearer",
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: input.refreshToken,
    scope: input.scope,
  };
}

async function issueOAuthTokens(input: {
  userId: string;
  clientId: string;
  scope: string;
}): Promise<OAuthTokenResponse> {
  await ensureMcpSchema();
  const accessToken = randomOAuthValue("wmcp_oat_");
  const refreshToken = randomOAuthValue("wmcp_ort_");
  const now = Date.now();
  await db.insert(mcpOauthTokens).values({
    userId: input.userId,
    clientId: input.clientId,
    accessTokenHash: hashOAuthValue(accessToken),
    refreshTokenHash: hashOAuthValue(refreshToken),
    scope: input.scope,
    accessExpiresAt: new Date(now + ACCESS_TTL_SECONDS * 1000),
    refreshExpiresAt: new Date(now + REFRESH_TTL_SECONDS * 1000),
  });
  return tokenResponse({ accessToken, refreshToken, scope: input.scope });
}

export async function exchangeOAuthCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier?: string;
}): Promise<OAuthTokenResponse | null> {
  if (!authorizeOAuthClient(input.clientId, input.clientSecret)) return null;
  const grant = await consumeOAuthAuthorizationCode({
    code: input.code,
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    codeVerifier: input.codeVerifier,
  });
  if (!grant) return null;
  return issueOAuthTokens({
    userId: grant.userId,
    clientId: input.clientId,
    scope: grant.scope,
  });
}

export async function refreshOAuthTokens(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}): Promise<OAuthTokenResponse | null> {
  if (!authorizeOAuthClient(input.clientId, input.clientSecret)) return null;
  await ensureMcpSchema();
  const [record] = await db
    .select()
    .from(mcpOauthTokens)
    .where(
      and(
        eq(mcpOauthTokens.refreshTokenHash, hashOAuthValue(input.refreshToken)),
        eq(mcpOauthTokens.clientId, input.clientId),
        isNull(mcpOauthTokens.revokedAt),
        gt(mcpOauthTokens.refreshExpiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!record) return null;

  const accessToken = randomOAuthValue("wmcp_oat_");
  const refreshToken = randomOAuthValue("wmcp_ort_");
  const now = Date.now();
  const [updated] = await db
    .update(mcpOauthTokens)
    .set({
      accessTokenHash: hashOAuthValue(accessToken),
      refreshTokenHash: hashOAuthValue(refreshToken),
      accessExpiresAt: new Date(now + ACCESS_TTL_SECONDS * 1000),
      refreshExpiresAt: new Date(now + REFRESH_TTL_SECONDS * 1000),
      lastUsedAt: null,
    })
    .where(and(eq(mcpOauthTokens.id, record.id), isNull(mcpOauthTokens.revokedAt)))
    .returning({ id: mcpOauthTokens.id });
  if (!updated) return null;
  return tokenResponse({ accessToken, refreshToken, scope: record.scope });
}

export async function lookupOAuthAccessToken(
  token: string,
): Promise<{ id: string; userId: string; scope: string } | null> {
  await ensureMcpSchema();
  const [record] = await db
    .select({
      id: mcpOauthTokens.id,
      userId: mcpOauthTokens.userId,
      scope: mcpOauthTokens.scope,
    })
    .from(mcpOauthTokens)
    .where(
      and(
        eq(mcpOauthTokens.accessTokenHash, hashOAuthValue(token)),
        isNull(mcpOauthTokens.revokedAt),
        gt(mcpOauthTokens.accessExpiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!record) return null;
  void db
    .update(mcpOauthTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpOauthTokens.id, record.id))
    .catch((error) => console.error("[mcp-oauth] last-used update failed:", error));
  return record;
}

export async function listOAuthConnections(userId: string): Promise<OAuthConnection[]> {
  await ensureMcpSchema();
  const rows = await db
    .select({
      id: mcpOauthTokens.id,
      clientId: mcpOauthTokens.clientId,
      scope: mcpOauthTokens.scope,
      createdAt: mcpOauthTokens.createdAt,
      lastUsedAt: mcpOauthTokens.lastUsedAt,
      accessExpiresAt: mcpOauthTokens.accessExpiresAt,
      refreshExpiresAt: mcpOauthTokens.refreshExpiresAt,
    })
    .from(mcpOauthTokens)
    .where(
      and(
        eq(mcpOauthTokens.userId, userId),
        isNull(mcpOauthTokens.revokedAt),
        gt(mcpOauthTokens.refreshExpiresAt, new Date()),
      ),
    );
  return rows
    .map((row) => ({
      id: row.id,
      clientId: row.clientId,
      client: oauthClientLabel(row.clientId),
      scope: row.scope,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      accessExpiresAt: row.accessExpiresAt.toISOString(),
      refreshExpiresAt: row.refreshExpiresAt.toISOString(),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function revokeOAuthConnection(userId: string, id: string): Promise<boolean> {
  await ensureMcpSchema();
  const [updated] = await db
    .update(mcpOauthTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(mcpOauthTokens.id, id),
        eq(mcpOauthTokens.userId, userId),
        isNull(mcpOauthTokens.revokedAt),
      ),
    )
    .returning({ id: mcpOauthTokens.id });
  return Boolean(updated);
}

export async function getOAuthGrant(
  userId: string,
  clientId: string,
): Promise<boolean> {
  await ensureMcpSchema();
  const candidates = isKnownOAuthClient(clientId)
    ? [...new Set([clientId, oauthClientId()])]
    : [clientId];
  const rows = await db
    .select({ allowed: mcpOauthGrants.allowed })
    .from(mcpOauthGrants)
    .where(
      and(
        eq(mcpOauthGrants.userId, userId),
        inArray(mcpOauthGrants.clientId, candidates),
      ),
    );
  return rows.some((row) => row.allowed);
}

export async function setOAuthGrant(
  userId: string,
  clientId: string,
  allowed: boolean,
): Promise<void> {
  await ensureMcpSchema();
  await db
    .insert(mcpOauthGrants)
    .values({ userId, clientId, allowed })
    .onConflictDoUpdate({
      target: [mcpOauthGrants.userId, mcpOauthGrants.clientId],
      set: { allowed, updatedAt: new Date() },
    });
}
