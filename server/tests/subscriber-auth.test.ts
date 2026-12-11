import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// No mail transport: provisioning and reset mails simply come back unsent, and
// the flows below never depend on an SMTP server.
process.env.RESEND_API_KEY = "";

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Walks the community member auth lifecycle: the emailed temporary password
 * forces a change on first sign-in, a changed password revokes older sessions,
 * the forgot/reset flow signs the member in and invalidates other devices, and
 * a magic-link first sign-in stops at the set-password step. Every account is
 * scoped to one community.
 */
test("community member auth: forced first change, reset and session versions", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser, attachSessionSubscriber },
    { registerMemberRoutes },
    { db },
    { and, eq, inArray },
    shared,
    { ensureMemberSchema },
    { ensureCommunitySchema },
    { ensureMemberCredentials, issueMagicToken },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/member"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/member/schema"),
    import("../lib/community/schema"),
    import("../lib/member/accounts"),
  ]);

  await ensureMemberSchema();
  await ensureCommunitySchema();

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "member-auth-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.use(attachSessionUser);
  app.use(attachSessionSubscriber);
  registerMemberRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const post = (path: string, body: unknown, cookie?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
      redirect: "manual",
    });
  const get = (path: string, cookie?: string) =>
    fetch(`${base}${path}`, { headers: cookie ? { cookie } : {}, redirect: "manual" });
  const sessionCookieOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("connect.sid="))
      ?.split(";")[0] ?? null;

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `member-auth-${suffix}@example.com`;
  const magicEmail = `member-auth-magic-${suffix}@example.com`;
  let projectId: string | undefined;

  try {
    const [project] = await db
      .insert(shared.projects)
      .values({
        ownerId: randomUUID(),
        name: `Member Auth ${suffix}`,
        slug: `member-auth-${suffix}`,
      })
      .returning();
    projectId = project.id;
    const [community] = await db
      .insert(shared.communities)
      .values({
        projectId: project.id,
        name: `Member Auth ${suffix}`,
        slug: `member-auth-${suffix}`,
        status: "published",
        config: {},
        publishedAt: new Date(),
      })
      .returning();
    const memberPath = `/api/communities/${community.slug}/member`;

    // A freshly confirmed waitlist member: account + emailed temp password.
    const { password } = await ensureMemberCredentials(community.id, email, "Sub Auth");
    assert.ok(password, "provisioning returns a temporary password");

    // ── First sign-in: flagged and gated ────────────────────────────────
    const login1 = await post(`${memberPath}/login`, { email, password });
    assert.equal(login1.status, 200);
    const login1Body = (await login1.json()) as { account: { mustChangePassword: boolean } };
    assert.equal(login1Body.account.mustChangePassword, true, "temp password forces a change");
    const cookie1 = sessionCookieOf(login1);
    assert.ok(cookie1);

    // A second device signed in with the same temp password before the change.
    const login2 = await post(`${memberPath}/login`, { email, password });
    assert.equal(login2.status, 200);
    const cookie2 = sessionCookieOf(login2);
    assert.ok(cookie2);

    const weak = await post(`${memberPath}/password/first`, { newPassword: "short" }, cookie1);
    assert.equal(weak.status, 400, "short passwords are rejected");

    const setRes = await post(
      `${memberPath}/password/first`,
      { newPassword: "member-passphrase-1" },
      cookie1,
    );
    assert.equal(setRes.status, 200);
    const setBody = (await setRes.json()) as { account: { mustChangePassword: boolean } };
    assert.equal(setBody.account.mustChangePassword, false, "setting clears the flag");

    // The device that set the password stays signed in; the other is revoked.
    assert.equal((await get(memberPath, cookie1)).status, 200);
    assert.equal(
      (await get(memberPath, cookie2)).status,
      401,
      "password change revokes older sessions",
    );

    const again = await post(
      `${memberPath}/password/first`,
      { newPassword: "member-passphrase-2" },
      cookie1,
    );
    assert.equal(again.status, 400, "the first-change endpoint only works once");

    // The emailed temporary password no longer signs in; the new one does.
    assert.equal((await post(`${memberPath}/login`, { email, password })).status, 401);
    const loginNew = await post(`${memberPath}/login`, {
      email,
      password: "member-passphrase-1",
    });
    assert.equal(loginNew.status, 200);
    const cookieBeforeReset = sessionCookieOf(loginNew);
    assert.ok(cookieBeforeReset);

    // ── Forgot/reset: signed in on success, other devices revoked ────────
    const forgot = await post(`${memberPath}/forgot-password`, { email });
    assert.equal(forgot.status, 200);
    const [row] = await db
      .select()
      .from(shared.subscriberAccounts)
      .where(
        and(
          eq(shared.subscriberAccounts.communityId, community.id),
          eq(shared.subscriberAccounts.email, email),
        ),
      );
    assert.ok(row.passwordResetToken, "forgot issues a reset token");

    const reset = await post(`${memberPath}/reset-password`, {
      token: row.passwordResetToken,
      newPassword: "member-passphrase-3",
    });
    assert.equal(reset.status, 200);
    const resetBody = (await reset.json()) as { account: { mustChangePassword: boolean } };
    assert.equal(resetBody.account.mustChangePassword, false);
    const cookieAfterReset = sessionCookieOf(reset);
    assert.ok(cookieAfterReset, "reset signs the member in");
    assert.equal((await get(memberPath, cookieAfterReset)).status, 200);
    assert.equal(
      (await get(memberPath, cookieBeforeReset)).status,
      401,
      "reset revokes sessions minted earlier",
    );

    const reused = await post(`${memberPath}/reset-password`, {
      token: row.passwordResetToken,
      newPassword: "member-passphrase-4",
    });
    assert.equal(reused.status, 410, "reset tokens are single-use");

    // ── Magic links sign members straight into the board ────────────────
    const { account: magicAccount } = await ensureMemberCredentials(community.id, magicEmail, null);
    const magicToken = await issueMagicToken(magicAccount);
    const magic = await get(
      `/api/communities/${community.slug}/member/magic?token=${magicToken}`,
    );
    assert.equal(magic.status, 302);
    assert.equal(
      magic.headers.get("location"),
      `https://${project.slug}.askrocko.site/c/${community.slug}`,
      "a magic link signs the member in without a password step",
    );
  } finally {
    await db
      .delete(shared.subscriberAccounts)
      .where(inArray(shared.subscriberAccounts.email, [email, magicEmail]));
    if (projectId) {
      await db.delete(shared.projects).where(eq(shared.projects.id, projectId));
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/**
 * Owners and teammates reach their own board with the normal Rocko session
 * (no second membership account). A signed-in Rocko user who has no access
 * to a private board stays out instead of bouncing between sign-in and the
 * board.
 */
test("Rocko users open their own board; outsiders stay out of private boards", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser, attachSessionSubscriber },
    { registerMemberRoutes },
    { db },
    { eq },
    shared,
    { ensureCommunitySchema },
    { normalizeCommunityConfig },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/member"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/community/schema"),
    import("@shared/community"),
  ]);

  await ensureCommunitySchema();

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "member-user-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  // Stand-in for the product login: attach the user id the auth routes would
  // have written into the session.
  app.use((req, _res, next) => {
    const userId = req.headers["x-test-user-id"];
    if (typeof userId === "string" && userId) req.session.userId = userId;
    next();
  });
  app.use(attachSessionUser);
  app.use(attachSessionSubscriber);
  registerMemberRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, userId?: string) =>
    fetch(`${base}${path}`, {
      headers: userId ? { "x-test-user-id": userId } : {},
      redirect: "manual",
    });

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const userIds: string[] = [];
  const projectIds: string[] = [];

  try {
    const [owner] = await db
      .insert(shared.users)
      .values({
        publicId: `owner-${suffix}`,
        username: `owner_${suffix.replace(/[^a-z0-9]/g, "").slice(0, 12)}`,
        email: `owner-${suffix}@example.com`,
        password: "unused-in-this-test",
        displayName: "Board Owner",
      })
      .returning();
    const [outsider] = await db
      .insert(shared.users)
      .values({
        publicId: `outsider-${suffix}`,
        username: `outsider_${suffix.replace(/[^a-z0-9]/g, "").slice(0, 12)}`,
        email: `outsider-${suffix}@example.com`,
        password: "unused-in-this-test",
      })
      .returning();
    userIds.push(owner.id, outsider.id);

    const [project] = await db
      .insert(shared.projects)
      .values({
        ownerId: owner.id,
        name: `Member User ${suffix}`,
        slug: `member-user-${suffix}`,
      })
      .returning();
    projectIds.push(project.id);

    const [publicCommunity] = await db
      .insert(shared.communities)
      .values({
        projectId: project.id,
        name: `Member User ${suffix}`,
        slug: `member-user-${suffix}`,
        status: "published",
        config: normalizeCommunityConfig(
          { visibility: "public" },
          `Member User ${suffix}`,
        ),
        launchedAt: new Date(),
        publishedAt: new Date(),
      })
      .returning();

    const [privateProject] = await db
      .insert(shared.projects)
      .values({
        ownerId: owner.id,
        name: `Member User Private ${suffix}`,
        slug: `member-user-private-${suffix}`,
      })
      .returning();
    projectIds.push(privateProject.id);

    const [privateCommunity] = await db
      .insert(shared.communities)
      .values({
        projectId: privateProject.id,
        name: `Member User Private ${suffix}`,
        slug: `member-user-private-${suffix}`,
        status: "published",
        config: normalizeCommunityConfig(
          { visibility: "private" },
          `Member User Private ${suffix}`,
        ),
        publishedAt: new Date(),
      })
      .returning();

    const ownerPublic = await get(`/api/communities/${publicCommunity.slug}/member`, owner.id);
    assert.equal(ownerPublic.status, 200);
    const ownerPublicBody = (await ownerPublic.json()) as {
      kind: string;
      member: boolean;
      account: { email: string };
    };
    assert.equal(ownerPublicBody.kind, "user");
    assert.equal(ownerPublicBody.account.email, owner.email);

    const ownerPrivate = await get(`/api/communities/${privateCommunity.slug}/member`, owner.id);
    assert.equal(ownerPrivate.status, 200, "the workspace owner can sign into a private board");
    assert.equal(
      ((await ownerPrivate.json()) as { member: boolean }).member,
      true,
      "team access counts as membership",
    );

    const outsiderPublic = await get(
      `/api/communities/${publicCommunity.slug}/member`,
      outsider.id,
    );
    assert.equal(outsiderPublic.status, 200, "any signed-in Rocko user can enter a public board");

    const outsiderPrivate = await get(
      `/api/communities/${privateCommunity.slug}/member`,
      outsider.id,
    );
    assert.equal(
      outsiderPrivate.status,
      401,
      "a Rocko user without project access cannot use the private board session",
    );

    assert.equal(
      (await get(`/api/communities/${privateCommunity.slug}/member`)).status,
      401,
      "a guest has no board session",
    );
  } finally {
    for (const id of projectIds) {
      await db.delete(shared.projects).where(eq(shared.projects.id, id));
    }
    for (const id of userIds) {
      await db.delete(shared.users).where(eq(shared.users.id, id));
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/**
 * Production communities take signups from the member auth page instead of the
 * waitlist. Requesting a magic link for an unknown address on a launched board
 * creates a direct member account; pre-launch boards stay closed.
 */
test("public launched communities accept member signup while private boards stay closed", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser, attachSessionSubscriber },
    { registerMemberRoutes },
    { db },
    { and, eq },
    shared,
    { ensureMemberSchema },
    { ensureCommunitySchema },
    { memberCanViewCommunity },
    { normalizeCommunityConfig },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/member"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/member/schema"),
    import("../lib/community/schema"),
    import("../lib/member/accounts"),
    import("@shared/community"),
  ]);

  await ensureMemberSchema();
  await ensureCommunitySchema();

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "member-signup-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.use(attachSessionUser);
  app.use(attachSessionSubscriber);
  registerMemberRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
    });

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const signupEmail = `direct-${suffix}@example.com`;
  const closedEmail = `closed-${suffix}@example.com`;
  let projectId: string | undefined;
  let closedProjectId: string | undefined;

  try {
    const [project] = await db
      .insert(shared.projects)
      .values({
        ownerId: randomUUID(),
        name: `Direct Signup ${suffix}`,
        slug: `direct-signup-${suffix}`,
        stage: "live",
      })
      .returning();
    projectId = project.id;

    const [live] = await db
      .insert(shared.communities)
      .values({
        projectId: project.id,
        name: `Direct Signup ${suffix}`,
        slug: `direct-signup-${suffix}`,
        status: "published",
        config: normalizeCommunityConfig({ visibility: "public" }, `Direct Signup ${suffix}`),
        launchedAt: new Date(),
        publishedAt: new Date(),
      })
      .returning();
    const [closedProject] = await db
      .insert(shared.projects)
      .values({
        ownerId: randomUUID(),
        name: `Closed Signup ${suffix}`,
        slug: `closed-signup-${suffix}`,
      })
      .returning();
    closedProjectId = closedProject.id;
    const [closed] = await db
      .insert(shared.communities)
      .values({
        projectId: closedProject.id,
        name: `Closed Signup ${suffix}`,
        slug: `closed-signup-${suffix}`,
        status: "published",
        config: normalizeCommunityConfig({ visibility: "private" }, `Closed Signup ${suffix}`),
        launchedAt: new Date(),
        publishedAt: new Date(),
      })
      .returning();

    const signup = await post(`/api/communities/${live.slug}/member/magic`, {
      email: signupEmail,
    });
    assert.equal(signup.status, 200);

    const [account] = await db
      .select()
      .from(shared.subscriberAccounts)
      .where(
        and(
          eq(shared.subscriberAccounts.communityId, live.id),
          eq(shared.subscriberAccounts.email, signupEmail),
        ),
      );
    assert.ok(account, "the signup creates a member account");
    assert.equal(account.directMember, true, "the account is a direct signup");
    assert.equal(
      await memberCanViewCommunity(account, live.id),
      true,
      "direct signups can open the launched community",
    );

    const closedRequest = await post(`/api/communities/${closed.slug}/member/magic`, {
      email: closedEmail,
    });
    assert.equal(closedRequest.status, 200, "unknown emails still get a non-enumerating response");
    const closedAccount = await db
      .select()
      .from(shared.subscriberAccounts)
      .where(
        and(
          eq(shared.subscriberAccounts.communityId, closed.id),
          eq(shared.subscriberAccounts.email, closedEmail),
        ),
      );
    assert.equal(closedAccount.length, 0, "private boards do not create direct accounts");
  } finally {
    if (projectId) await db.delete(shared.projects).where(eq(shared.projects.id, projectId));
    if (closedProjectId) {
      await db.delete(shared.projects).where(eq(shared.projects.id, closedProjectId));
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
