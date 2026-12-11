import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// No mail transport in tests: the callback's background emails are no-ops.
process.env.RESEND_API_KEY = "";
process.env.ALLOW_AUTH = "enabled";

const hasDb = Boolean(process.env.DATABASE_URL);

/** Minimal express-session stand-in: regenerate/save are synchronous no-ops. */
function fakeSession() {
  return {
    regenerate(cb: (err?: unknown) => void) {
      cb();
    },
    save(cb?: (err?: unknown) => void) {
      cb?.();
    },
  } as Record<string, unknown> & {
    regenerate: (cb: (err?: unknown) => void) => void;
    save: (cb?: (err?: unknown) => void) => void;
  };
}

async function makeServer() {
  const [{ default: express }, { registerGoogleAuthRoutes }] = await Promise.all([
    import("express"),
    import("../routes/google-auth"),
  ]);
  const app = express();
  app.use(express.json());
  const shared = { session: fakeSession() };
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = shared.session;
    next();
  });
  registerGoogleAuthRoutes(app);
  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, base, shared };
}

function closeServer(server: Server) {
  return new Promise<void>((resolve) => server.close(() => resolve()));
}

test("google auth is off until both credentials are set", async (t) => {
  const { googleAuthConfigured } = await import("../routes/google-auth");
  const savedId = process.env.GOOGLE_CLIENT_ID;
  const savedSecret = process.env.GOOGLE_CLIENT_SECRET;
  try {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    assert.equal(googleAuthConfigured(), false);

    process.env.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
    assert.equal(googleAuthConfigured(), false, "secret is still missing");
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    assert.equal(googleAuthConfigured(), true);
  } finally {
    if (savedId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = savedId;
    if (savedSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = savedSecret;
  }
});

test("start route redirects to Google with a session state", async (t) => {
  const savedId = process.env.GOOGLE_CLIENT_ID;
  const savedSecret = process.env.GOOGLE_CLIENT_SECRET;
  const { server, base, shared } = await makeServer();
  t.after(() => closeServer(server));
  try {
    // Unconfigured: back to sign-in with a message, never to Google.
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    const off = await fetch(`${base}/api/auth/v2/google`, { redirect: "manual" });
    assert.equal(off.status, 302);
    assert.equal(off.headers.get("location"), "/auth/login?error=google_unavailable");

    process.env.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    const on = await fetch(`${base}/api/auth/v2/google?from=signup&next=%2Fauth%2Fonboarding`, {
      redirect: "manual",
    });
    assert.equal(on.status, 302);
    const location = new URL(on.headers.get("location") ?? "");
    assert.equal(location.origin, "https://accounts.google.com");
    assert.equal(location.searchParams.get("client_id"), "client-id.apps.googleusercontent.com");
    assert.ok((location.searchParams.get("scope") ?? "").includes("email"));
    assert.ok(location.searchParams.get("redirect_uri")?.endsWith("/api/auth/v2/google/callback"));
    const oauth = shared.session.googleOAuth as { state: string; next: string | null; from: string };
    assert.equal(oauth.state, location.searchParams.get("state"));
    assert.equal(oauth.next, "/auth/onboarding");
    assert.equal(oauth.from, "signup");
  } finally {
    if (savedId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = savedId;
    if (savedSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = savedSecret;
  }
});

test("callback rejects a forged state", async (t) => {
  process.env.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";
  const { server, base, shared } = await makeServer();
  t.after(() => closeServer(server));
  shared.session.googleOAuth = { state: "real-state", next: null, from: "login" };

  const res = await fetch(`${base}/api/auth/v2/google/callback?state=wrong&code=x`, {
    redirect: "manual",
  });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/auth/login?error=google_state");
});

test("callback creates the account, generates a username and starts onboarding", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  process.env.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";

  const [{ storage }, { db }, { eq }, sharedSchema] = await Promise.all([
    import("../storage"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
  ]);

  const suffix = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const email = `google-test-${suffix}@example.test`;
  const { server, base, shared } = await makeServer();
  t.after(() => closeServer(server));
  shared.session.googleOAuth = { state: "state-1", next: null, from: "login" };

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return new Response(JSON.stringify({ access_token: "access-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return new Response(
        JSON.stringify({
          sub: "google-sub",
          email,
          email_verified: true,
          name: "Google Tester",
          picture: "https://example.test/avatar.png",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return realFetch(input, init);
  }) as typeof fetch;

  try {
    const res = await fetch(`${base}/api/auth/v2/google/callback?state=state-1&code=abc`, {
      redirect: "manual",
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/auth/onboarding");

    const user = await storage.getUserByEmail(email);
    assert.ok(user, "google user was created");
    assert.equal(user!.emailVerified, true);
    assert.equal(user!.displayName, "Google Tester");
    assert.equal(user!.username, "google_tester");
    assert.ok(user!.password.startsWith("oauth_"), "password marker is unusable");
    const { isUsablePasswordHash } = await import("../password");
    assert.equal(isUsablePasswordHash(user!.password), false);

    const onboarding = await storage.getOnboardingSession(user!.id);
    assert.equal(onboarding?.currentStep, "project");
    assert.equal(onboarding?.emailVerificationStatus, "verified");

    // A second account with the same name gets a suffixed username.
    const other = await storage.createUser({
      username: "google_tester2",
      email: `occupier-${suffix}@example.test`,
      password: `oauth_${"x".repeat(48)}`,
    });
    const { generateUsernameForGoogle } = await import("../routes/google-auth");
    const nextName = await generateUsernameForGoogle("Google Tester", `other-${suffix}@example.test`);
    assert.ok(!["google_tester", "google_tester2"].includes(nextName));

    // Existing account: same email signs in instead of creating a duplicate.
    shared.session.googleOAuth = { state: "state-2", next: "/projects/home", from: "login" };
    const again = await fetch(`${base}/api/auth/v2/google/callback?state=state-2&code=abc`, {
      redirect: "manual",
    });
    assert.equal(again.status, 302);
    assert.equal(again.headers.get("location"), "/projects/home");

    // Accounts with TOTP enabled still stop at the two-factor step.
    await storage.updateUser(user!.id, { totpEnabled: true });
    shared.session.googleOAuth = { state: "state-3", next: null, from: "login" };
    const totp = await fetch(`${base}/api/auth/v2/google/callback?state=state-3&code=abc`, {
      redirect: "manual",
    });
    assert.equal(totp.status, 302);
    assert.ok((totp.headers.get("location") ?? "").startsWith("/auth/two-factor?challenge="));

    await storage.deleteUser(other.id).catch(() => {});
  } finally {
    globalThis.fetch = realFetch;
    const user = await storage.getUserByEmail(email).catch(() => undefined);
    if (user) await storage.deleteUser(user.id).catch(() => {});
    await db.delete(sharedSchema.users).where(eq(sharedSchema.users.email, `other-${suffix}@example.test`)).catch(() => {});
  }
});

test("community google sign-in hands the session to the tenant origin", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  process.env.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";

  const [
    { default: express },
    { default: session },
    { registerGoogleAuthRoutes },
    { registerMemberRoutes },
    { attachSessionSubscriber },
    { db },
    { eq },
    shared,
    { ensureMemberSchema },
    { ensureDirectMemberAccount },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../routes/google-auth"),
    import("../routes/member"),
    import("../auth"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/member/schema"),
    import("../lib/member/accounts"),
  ]);

  await ensureMemberSchema();

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "google-member-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.use(attachSessionSubscriber);
  registerGoogleAuthRoutes(app);
  registerMemberRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `google-member-${suffix}@example.test`;
  const hostname = `community-${suffix}.example.test`;
  let projectId: string | undefined;
  const realFetch = globalThis.fetch;

  t.after(async () => {
    globalThis.fetch = realFetch;
    if (projectId) {
      await db.delete(shared.projects).where(eq(shared.projects.id, projectId)).catch(() => {});
    }
    await closeServer(server);
  });

  const cookieOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("connect.sid="))
      ?.split(";")[0] ?? null;

  const [project] = await db
    .insert(shared.projects)
    .values({
      ownerId: randomUUID(),
      name: `Google Member ${suffix}`,
      slug: `google-member-${suffix}`,
    })
    .returning();
  projectId = project.id;
  const [community] = await db
    .insert(shared.communities)
    .values({
      projectId: project.id,
      name: `Google Member ${suffix}`,
      slug: `google-member-${suffix}`,
      status: "published",
      config: {},
      publishedAt: new Date(),
    })
    .returning();
  await db.insert(shared.customDomains).values({
    projectId: project.id,
    communityId: community.id,
    hostname,
    status: "active",
  });
  await ensureDirectMemberAccount(community.id, email, "Google Member");

  const startQuery = new URLSearchParams({
    from: "login",
    workspace: project.slug,
    community: community.slug,
    origin: `https://${hostname}`,
    next: `/c/${community.slug}`,
  });
  const start = await realFetch(`${base}/api/auth/v2/google?${startQuery}`, {
    redirect: "manual",
  });
  assert.equal(start.status, 302);
  const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
  assert.ok(state);
  const cookie = cookieOf(start);
  assert.ok(cookie);

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return new Response(JSON.stringify({ access_token: "access-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return new Response(
        JSON.stringify({
          sub: "google-member-sub",
          email,
          email_verified: true,
          name: "Google Member",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const callback = await realFetch(
    `${base}/api/auth/v2/google/callback?state=${encodeURIComponent(state)}&code=abc`,
    { headers: { cookie }, redirect: "manual" },
  );
  globalThis.fetch = realFetch;

  assert.equal(callback.status, 302);
  const handoffUrl = new URL(callback.headers.get("location") ?? "");
  assert.equal(handoffUrl.origin, `https://${hostname}`);
  assert.equal(handoffUrl.pathname, `/api/communities/${community.slug}/member/google`);
  assert.equal(handoffUrl.searchParams.get("next"), `/c/${community.slug}`);
  const handoffToken = handoffUrl.searchParams.get("token");
  assert.ok(handoffToken);

  const handoff = await realFetch(`${base}${handoffUrl.pathname}${handoffUrl.search}`, {
    redirect: "manual",
  });
  assert.equal(handoff.status, 302);
  assert.equal(handoff.headers.get("location"), `/c/${community.slug}`);
  const memberCookie = cookieOf(handoff);
  assert.ok(memberCookie);

  const member = await realFetch(`${base}/api/communities/${community.slug}/member`, {
    headers: { cookie: memberCookie },
    redirect: "manual",
  });
  assert.equal(member.status, 200);
  const body = (await member.json()) as { kind: string; account: { email: string } };
  assert.equal(body.kind, "member");
  assert.equal(body.account.email, email);

  const replay = await realFetch(`${base}${handoffUrl.pathname}${handoffUrl.search}`, {
    redirect: "manual",
  });
  assert.equal(
    replay.headers.get("location"),
    `/c/${community.slug}/auth?error=google_failed`,
  );
});
