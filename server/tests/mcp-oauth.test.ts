import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const hasDb = Boolean(process.env.DATABASE_URL);

test("ChatGPT CIMD clients complete the OAuth + PKCE flow", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerOAuthRoutes },
    { db },
    { eq },
    shared,
    { ensureMcpSchema },
    { lookupOAuthAccessToken, oauthIssuer },
    { pkceChallengeForVerifier },
  ] = await Promise.all([
    import("express"),
    import("../routes/oauth"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/mcp/schema"),
    import("../lib/mcp/oauth"),
    import("../lib/mcp/oauth-clients"),
  ]);

  await ensureMcpSchema();

  const ownerId = randomUUID();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(shared.users).values({
    id: ownerId,
    publicId: `oauth-${suffix}`,
    username: `oauth-${suffix}`,
    email: `oauth-${suffix}@example.test`,
    password: "test-only",
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = {
      id: ownerId,
      email: `oauth-${suffix}@example.test`,
      accountStatus: "active",
    };
    next();
  });
  registerOAuthRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const clientId = "https://chatgpt.com/oauth/client.json";
  const redirectUri = "https://chatgpt.com/connector/oauth/callback-123";
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = pkceChallengeForVerifier(verifier);

  try {
    const authorized = await fetch(`${base}/api/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "read write",
        state: "state-123",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: "https://mcp.askrocko.com",
      }),
    });
    assert.equal(authorized.status, 200);
    const authorizedBody = (await authorized.json()) as { redirectUrl?: string };
    const redirect = new URL(authorizedBody.redirectUrl ?? "");
    assert.equal(redirect.origin + redirect.pathname, redirectUri);
    assert.equal(redirect.searchParams.get("state"), "state-123");
    assert.equal(redirect.searchParams.get("iss"), oauthIssuer());
    const code = redirect.searchParams.get("code");
    assert.ok(code);

    const grant = await fetch(
      `${base}/api/oauth/grants?clientId=${encodeURIComponent(clientId)}`,
    );
    assert.equal(grant.status, 200);
    assert.equal(((await grant.json()) as { allowed: boolean }).allowed, true);

    const tokenResponse = await fetch(`${base}/api/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenResponse.status, 200);
    const tokens = (await tokenResponse.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      scope: string;
    };
    assert.equal(tokens.token_type, "bearer");
    assert.equal(tokens.scope, "read write");
    assert.match(tokens.access_token, /^wmcp_oat_/);

    const record = await lookupOAuthAccessToken(tokens.access_token);
    assert.equal(record?.userId, ownerId);

    const replay = await fetch(`${base}/api/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      }),
    });
    assert.equal(replay.status, 400);

    const refreshed = await fetch(`${base}/api/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      }),
    });
    assert.equal(refreshed.status, 200);
    const refreshedTokens = (await refreshed.json()) as { access_token: string };
    assert.match(refreshedTokens.access_token, /^wmcp_oat_/);
  } finally {
    await db.delete(shared.users).where(eq(shared.users.id, ownerId));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("public clients cannot skip PKCE", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [{ default: express }, { registerOAuthRoutes }] = await Promise.all([
    import("express"),
    import("../routes/oauth"),
  ]);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = { id: randomUUID() };
    next();
  });
  registerOAuthRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const response = await fetch(`${base}/api/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        response_type: "code",
        client_id: "https://chatgpt.com/oauth/client.json",
        redirect_uri: "https://chatgpt.com/connector/oauth/callback-123",
        scope: "read write",
      }),
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
