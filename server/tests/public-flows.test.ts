import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// No mail transport: subscribe confirms instantly (the fallback production
// behaviour), and the double opt-in confirm endpoint is driven with a seeded
// pending row so the test never depends on an unreachable SMTP server.
process.env.RESEND_API_KEY = "";

const hasDb = Boolean(process.env.DATABASE_URL);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Walks the public product flows against the real routes and database:
 * subscribe (instant confirm), the emailed confirm link, referral boost,
 * unsubscribe (token + one-click), and community sign-in with a member post.
 * Everything created here is deleted in `finally`.
 */
test("public waitlist and community flows work end to end", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser, attachSessionSubscriber },
    { registerWaitlistRoutes },
    { registerCommunityRoutes },
    { registerMemberRoutes },
    { db },
    { and, eq, inArray },
    shared,
    { ensureCommunitySchema },
    { ensureWaitlistSchema },
    { ensureProjectBrandSchema, ensureProjectRewardsSchema, ensureProjectStageSchema },
    { storage },
    { ensureMemberAccount, ensureMemberCredentials, markCredentialsSent },
    { normalizeWaitlistConfig },
    { normalizeCommunityConfig },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/waitlists"),
    import("../routes/communities"),
    import("../routes/member"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/community/schema"),
    import("../lib/waitlist/schema"),
    import("../lib/project/schema"),
    import("../storage"),
    import("../lib/member/accounts"),
    import("@shared/waitlist"),
    import("@shared/community"),
  ]);

  await ensureWaitlistSchema();
  await ensureCommunitySchema();
  await ensureProjectBrandSchema();
  await ensureProjectRewardsSchema();
  await ensureProjectStageSchema();

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "public-flows-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.use(attachSessionUser);
  app.use(attachSessionSubscriber);
  registerWaitlistRoutes(app);
  registerCommunityRoutes(app);
  registerMemberRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const emails: string[] = [];
  let projectId: string | undefined;
  let secondProjectId: string | undefined;

  const post = (path: string, body: unknown, cookie?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
      redirect: "manual",
    });
  const put = (path: string, body: unknown, cookie?: string) =>
    fetch(`${base}${path}`, {
      method: "PUT",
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

  try {
    const project = await storage.createProject(randomUUID(), {
      name: `E2E ${suffix}`,
      slug: `e2e-${suffix}`,
    });
    projectId = project.id;
    // A public board is readable anonymously only after the workspace is Live.
    await db.update(shared.projects).set({ stage: "live" }).where(eq(shared.projects.id, project.id));
    // Member posting, attachments and groups are Basic-and-above features.
    await db.insert(shared.subscriptions).values({ projectId: project.id, plan: "pro" });

    // Referral rewards must hotlink into the confirm response once published.
    await db
      .update(shared.projects)
      .set({
        rewards: {
          status: "published",
          rewards: [
            {
              id: "r1",
              threshold: 1,
              title: "Founding member",
              description: "Thanks for bringing someone.",
              type: "custom",
              code: "FOUNDER",
              url: "",
            },
          ],
        },
      })
      .where(eq(shared.projects.id, project.id));

    const waitlistSlug = `e2e-wl-${suffix}`;
    const [waitlist] = await db
      .insert(shared.waitlists)
      .values({
        projectId: project.id,
        name: `E2E Waitlist ${suffix}`,
        slug: waitlistSlug,
        template: "round",
        status: "published",
        config: normalizeWaitlistConfig({}, "round", `E2E Waitlist ${suffix}`),
        publishedAt: new Date(),
      })
      .returning();

    const communitySlug = `e2e-cc-${suffix}`;
    const [community] = await db
      .insert(shared.communities)
      .values({
        projectId: project.id,
        name: `E2E Community ${suffix}`,
        slug: communitySlug,
        status: "published",
        config: normalizeCommunityConfig(
          { approval: "on_join", visibility: "public", allowWaitlistJoin: true, membersCanPost: true },
          `E2E Community ${suffix}`,
        ),
        launchedAt: new Date(),
        publishedAt: new Date(),
      })
      .returning();
    await db
      .update(shared.waitlists)
      .set({ communityId: community.id })
      .where(eq(shared.waitlists.id, waitlist.id));

    // Five confirmed fillers so the referral boost is actually observable.
    await db.insert(shared.waitlistSubscribers).values(
      Array.from({ length: 5 }, (_, index) => ({
        waitlistId: waitlist.id,
        email: `filler-${index}-${suffix}@example.com`,
        position: index + 1,
        referralCode: `F${index}${suffix.replace(/[^a-z0-9]/gi, "").slice(0, 10)}`,
        status: "confirmed",
        confirmedAt: new Date(),
        unsubscribeToken: randomUUID(),
      })),
    );

    // ── Public waitlist payload ──────────────────────────────────────────
    const publicRes = await get(`/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}`);
    assert.equal(publicRes.status, 200);
    const publicBody = (await publicRes.json()) as Record<string, unknown>;
    assert.equal(publicBody.slug, waitlistSlug);
    assert.equal(
      (publicBody.config as { brand: { name: string } }).brand.name,
      `E2E Waitlist ${suffix}`,
    );

    const missing = await get(`/api/public/workspaces/${project.slug}/waitlists/does-not-exist-${suffix}`);
    assert.equal(missing.status, 404);

    // ── Double opt-in link: a seeded pending row confirms through the API ─
    const aliceEmail = `alice-${suffix}@example.com`;
    emails.push(aliceEmail);
    const aliceToken = randomUUID();
    const [alicePending] = await db
      .insert(shared.waitlistSubscribers)
      .values({
        waitlistId: waitlist.id,
        email: aliceEmail,
        name: "Alice",
        position: 6,
        referralCode: `al${suffix.replace(/[^a-z0-9]/gi, "").slice(0, 10)}`,
        status: "pending",
        confirmToken: aliceToken,
        confirmTokenExpiresAt: new Date(Date.now() + 48 * 3600_000),
        unsubscribeToken: randomUUID(),
      })
      .returning();

    const aliceConfirm = await post(`/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/confirm`, {
      token: aliceToken,
    });
    assert.equal(aliceConfirm.status, 200);
    const aliceConfirmBody = (await aliceConfirm.json()) as Record<string, unknown>;
    assert.equal(aliceConfirmBody.alreadyConfirmed, false);
    assert.equal(aliceConfirmBody.position, 6);
    assert.equal(aliceConfirmBody.referrals, 0);
    assert.ok(String(aliceConfirmBody.referralUrl).includes(alicePending.referralCode));
    const firstRewards = (aliceConfirmBody.rewards as {
      rewards: { title: string; code: string }[];
    }).rewards;
    assert.equal(firstRewards[0].title, "Founding member");
    assert.equal(firstRewards[0].code, "", "a locked coupon code must not leak");
    assert.equal((aliceConfirmBody.community as { status: string }).status, "approved");
    assert.equal(aliceConfirmBody.subscriberCount, 6);
    const aliceConfirmCookie = sessionCookieOf(aliceConfirm);
    assert.ok(aliceConfirmCookie, "confirming also signs the member into the board");
    assert.equal(
      (await get(`/api/communities/${communitySlug}/member`, aliceConfirmCookie)).status,
      200,
    );

    const [aliceConfirmedRow] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.id, alicePending.id));
    assert.equal(aliceConfirmedRow.status, "confirmed");
    assert.equal(aliceConfirmedRow.communityStatus, "approved");

    // ── Subscribe: instant confirm with a real position and referral link ─
    const bobEmail = `bob-${suffix}@example.com`;
    emails.push(bobEmail);
    const bobSubscribe = await post(`/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/subscribe`, {
      values: { email: bobEmail, name: "Bob" },
      ref: alicePending.referralCode,
    });
    assert.equal(bobSubscribe.status, 201);
    const bobBody = (await bobSubscribe.json()) as Record<string, unknown>;
    assert.equal(bobBody.pending, false);
    assert.equal(bobBody.position, 7);
    assert.match(String(bobBody.referralUrl), /ref=/);

    const [bobRow] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.email, bobEmail));
    assert.equal(bobRow.status, "confirmed");
    assert.equal(bobRow.referredBy, alicePending.referralCode);

    // Submitting again is idempotent: no new row, no extra lifecycle email.
    const bobAgain = await post(`/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/subscribe`, {
      values: { email: bobEmail, name: "Bob" },
    });
    assert.equal(bobAgain.status, 200);
    const bobAgainBody = (await bobAgain.json()) as Record<string, unknown>;
    assert.equal(bobAgainBody.pending, false);
    assert.equal(bobAgainBody.duplicate, true);
    assert.equal(bobAgainBody.position, 7);

    // Re-opening the confirmed link reports the referral boost.
    const aliceAgain = await post(`/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/confirm`, {
      token: aliceToken,
    });
    assert.equal(aliceAgain.status, 200);
    const aliceAgainBody = (await aliceAgain.json()) as Record<string, unknown>;
    assert.equal(aliceAgainBody.alreadyConfirmed, true);
    assert.equal(aliceAgainBody.referrals, 1);
    assert.equal(aliceAgainBody.position, 1, "the referral boost moves her to the top of the list");
    assert.equal(aliceAgainBody.effectivePosition, 1);
    assert.equal(
      (aliceAgainBody.rewards as { rewards: { code: string }[] }).rewards[0].code,
      "FOUNDER",
      "the coupon is delivered once the referral target is met",
    );

    // ── Community sign-in and a member post ──────────────────────────────
    const board = await get(`/api/communities/${communitySlug}`);
    assert.equal(board.status, 200);
    const boardBody = (await board.json()) as {
      members?: Array<{ initialsSource?: string; referrals?: number }>;
      stats?: { referrals?: number };
    };
    assert.ok(
      (boardBody.members ?? []).every((member) => !String(member.initialsSource ?? "").includes("@")),
      "the public member wall never exposes email addresses",
    );
    assert.equal(boardBody.stats?.referrals, 1, "the board counts confirmed referrals");

    const memberPath = `/api/communities/${communitySlug}/member`;
    let login: Response | null = null;
    let memberPassword = "";
    // A background credentials mail may race the explicit rotation, so retry.
    for (let attempt = 0; attempt < 3 && !login; attempt += 1) {
      const { password, account, pendingPasswordHash } = await ensureMemberCredentials(
        community.id,
        aliceEmail,
        "Alice",
      );
      if (!password) {
        await sleep(100);
        continue;
      }
      // A rotation is only persisted once the provider accepts the mail;
      // emulate that success so the issued password is the stored one, and
      // mark delivery so a late background send cannot rotate it again.
      await markCredentialsSent(account.id, pendingPasswordHash);
      memberPassword = password;
      const res = await post(`${memberPath}/login`, { email: aliceEmail, password });
      if (res.status === 200) login = res;
      else await sleep(120);
    }
    assert.ok(login, "member can sign in with the issued credentials");
    const memberCookie = sessionCookieOf(login);
    assert.ok(memberCookie, "member login sets a subscriber session");

    type MemberSessionShape = {
      kind: "member" | "user";
      account: { name: string | null; avatarUrl: string | null; mustChangePassword: boolean };
      community: { id: string; slug: string };
      member: boolean;
      membership: {
        communityStatus: string;
        communityReviewedAt: string | null;
        communityRejectionReason: string | null;
        confirmedAt: string | null;
        stage: string;
      } | null;
    };
    const session = await get(memberPath, memberCookie!);
    assert.equal(session.status, 200);
    const sessionBody = (await session.json()) as MemberSessionShape;
    assert.equal(sessionBody.kind, "member");
    assert.equal(sessionBody.member, true, "an approved waitlist member can sign in");
    assert.equal(sessionBody.community.id, community.id);
    assert.match(
      sessionBody.account.avatarUrl ?? "",
      /^https:\/\/api\.dicebear\.com\/10\.x\/waves\/svg\?seed=/,
      "a new account starts with a generated waves avatar",
    );
    assert.ok(sessionBody.membership, "the session carries the waitlist membership");
    assert.equal(sessionBody.membership.communityStatus, "approved");
    assert.equal(sessionBody.membership.stage, "member");
    assert.ok(sessionBody.membership.confirmedAt, "membership carries the application date");
    assert.ok(sessionBody.membership.communityReviewedAt, "membership carries the decision date");
    assert.equal(sessionBody.membership.communityRejectionReason, null);

    const memberPost = await post(
      `/api/communities/${communitySlug}/posts`,
      { title: "Hello from the e2e test", body: "It works.", tag: "Feedback" },
      memberCookie!,
    );
    assert.equal(memberPost.status, 201);
    const memberPostBody = (await memberPost.json()) as { post: { id: string } };
    const votePath = `/api/communities/${communitySlug}/posts/${memberPostBody.post.id}/vote`;
    const removeVote = await fetch(`${base}${votePath}`, {
      method: "DELETE",
      headers: { cookie: memberCookie! },
    });
    assert.equal(removeVote.status, 200);
    assert.equal(((await removeVote.json()) as { votes: number }).votes, 0);
    const addVote = await fetch(`${base}${votePath}`, {
      method: "POST",
      headers: { cookie: memberCookie! },
    });
    assert.equal(addVote.status, 200);
    assert.equal(((await addVote.json()) as { votes: number }).votes, 1);
    const votes = await get(`/api/communities/${communitySlug}/my-votes`, memberCookie!);
    assert.equal(votes.status, 200);
    assert.ok(
      ((await votes.json()) as { postIds: string[] }).postIds.includes(memberPostBody.post.id),
      "the upvote is stored against the member",
    );

    const anonymousPost = await post(`/api/communities/${communitySlug}/posts`, {
      title: "Nope",
      tag: "Feedback",
    });
    assert.equal(anonymousPost.status, 401);

    // ── Waitlist OTP verification confirms the same member path ──────────
    const carolEmail = `carol-${suffix}@example.com`;
    emails.push(carolEmail);
    await db.insert(shared.waitlistSubscribers).values({
      waitlistId: waitlist.id,
      email: carolEmail,
      name: "Carol",
      position: 8,
      referralCode: `ca${suffix.replace(/[^a-z0-9]/gi, "").slice(0, 10)}`,
      status: "pending",
      confirmToken: "482913",
      confirmTokenExpiresAt: new Date(Date.now() + 48 * 3600_000),
      unsubscribeToken: randomUUID(),
    });
    const wrongOtp = await post(
      `/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/verify`,
      { email: carolEmail, code: "000000" },
    );
    assert.equal(wrongOtp.status, 400);
    const otp = await post(
      `/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/verify`,
      { email: carolEmail, code: "482913" },
    );
    assert.equal(otp.status, 200);
    const otpBody = (await otp.json()) as {
      position: number;
      community?: { status: string };
    };
    assert.equal(otpBody.position, 8);
    assert.equal(otpBody.community?.status, "approved");
    assert.ok(sessionCookieOf(otp), "verification signs the member into the board");

    // ── Member accounts are scoped to one community ──────────────────────
    const [secondProject] = await db
      .insert(shared.projects)
      .values({
        ownerId: randomUUID(),
        name: `E2E Second ${suffix}`,
        slug: `e2e-second-${suffix}`,
      })
      .returning();
    secondProjectId = secondProject.id;
    const [secondCommunity] = await db
      .insert(shared.communities)
      .values({
        projectId: secondProject.id,
        name: `E2E Second ${suffix}`,
        slug: `e2e-cc2-${suffix}`,
        status: "published",
        config: normalizeCommunityConfig(
          { visibility: "public", membersCanPost: true },
          `E2E Second ${suffix}`,
        ),
        launchedAt: new Date(),
        publishedAt: new Date(),
      })
      .returning();

    const foreignSession = await get(
      `/api/communities/${secondCommunity.slug}/member`,
      memberCookie!,
    );
    assert.equal(foreignSession.status, 401, "a board login never carries to another community");

    const foreignPost = await post(
      `/api/communities/${secondCommunity.slug}/posts`,
      { title: "Wrong board", body: "Should not publish.", tag: "Feedback" },
      memberCookie!,
    );
    assert.equal(foreignPost.status, 401, "another board needs its own sign-in");

    // The same email gets an independent account and password per community.
    const secondCredentials = await ensureMemberCredentials(
      secondCommunity.id,
      aliceEmail,
      "Alice",
    );
    assert.ok(secondCredentials.password, "the second community provisions its own account");
    assert.notEqual(
      secondCredentials.password,
      memberPassword,
      "each community issues a different password",
    );
    const secondLogin = await post(`/api/communities/${secondCommunity.slug}/member/login`, {
      email: aliceEmail,
      password: secondCredentials.password,
    });
    assert.equal(secondLogin.status, 200);
    const secondCookie = sessionCookieOf(secondLogin);
    assert.ok(secondCookie);
    assert.equal(
      (
        await get(`/api/communities/${secondCommunity.slug}/member`, secondCookie!)
      ).status,
      200,
    );
    assert.equal(
      (await get(memberPath, secondCookie!)).status,
      401,
      "the second community's login does not open the first board",
    );

    // ── Community account management ─────────────────────────────────────
    const rename = await put(memberPath, { name: "Alice Member" }, memberCookie!);
    assert.equal(rename.status, 200);
    const renamed = (await rename.json()) as { account: { name: string | null } };
    assert.equal(renamed.account.name, "Alice Member");

    // Profile pictures accept images only. Object storage may be unconfigured
    // in tests, in which case a valid image reports the outage instead.
    const avatarForm = new FormData();
    avatarForm.append(
      "avatar",
      new Blob(
        [
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        ],
        { type: "image/png" },
      ),
      "avatar.png",
    );
    const avatarUpload = await fetch(`${base}${memberPath}/avatar`, {
      method: "POST",
      body: avatarForm,
      headers: { cookie: memberCookie! },
      redirect: "manual",
    });
    assert.ok(
      avatarUpload.status === 200 || avatarUpload.status === 503,
      "a valid PNG uploads or reports storage unavailable",
    );
    if (avatarUpload.status === 200) {
      const uploaded = (await avatarUpload.json()) as { account: { avatarUrl: string | null } };
      assert.ok(uploaded.account.avatarUrl, "upload stores the profile picture URL");
      const removed = await fetch(`${base}${memberPath}/avatar`, {
        method: "DELETE",
        headers: { cookie: memberCookie! },
        redirect: "manual",
      });
      assert.equal(removed.status, 200);
      const removedBody = (await removed.json()) as { account: { avatarUrl: string | null } };
      assert.equal(removedBody.account.avatarUrl, null, "removing clears the profile picture");
    }

    const badAvatarForm = new FormData();
    badAvatarForm.append("avatar", new Blob(["not an image"], { type: "text/plain" }), "notes.txt");
    const badAvatar = await fetch(`${base}${memberPath}/avatar`, {
      method: "POST",
      body: badAvatarForm,
      headers: { cookie: memberCookie! },
      redirect: "manual",
    });
    assert.equal(badAvatar.status, 400, "non-image uploads are rejected");

    const passwordChange = await post(
      `${memberPath}/password`,
      { currentPassword: memberPassword, newPassword: "member-passphrase-2" },
      memberCookie!,
    );
    assert.equal(passwordChange.status, 200);

    const memberLogout = await post(`${memberPath}/logout`, {}, memberCookie!);
    assert.equal(memberLogout.status, 200);
    const afterLogout = await get(memberPath, memberCookie!);
    assert.equal(afterLogout.status, 401);

    const relogin = await post(`${memberPath}/login`, {
      email: aliceEmail,
      password: "member-passphrase-2",
    });
    assert.equal(relogin.status, 200);
    const reloginCookie = sessionCookieOf(relogin);
    assert.ok(reloginCookie);
    const reloginBody = (await relogin.json()) as { account: { name: string | null } };
    assert.equal(reloginBody.account.name, "Alice Member");

    // ── Unsubscribe: token form and RFC 8058 one-click ───────────────────
    await ensureMemberAccount(community.id, bobEmail, "Bob");
    await db
      .update(shared.waitlistSubscribers)
      .set({ communityStatus: "approved", communityJoinedAt: new Date() })
      .where(eq(shared.waitlistSubscribers.id, bobRow.id));
    const bobUnsubscribe = await post("/api/public/waitlists/unsubscribe", {
      token: bobRow.unsubscribeToken,
    });
    assert.equal(bobUnsubscribe.status, 200);
    const [bobAfter] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.id, bobRow.id));
    assert.equal(bobAfter.status, "unsubscribed");
    assert.ok(bobAfter.unsubscribedAt);
    assert.equal(bobAfter.communityStatus, "none", "unsubscribe revokes the community decision");
    const [bobAccountAfter] = await db
      .select()
      .from(shared.subscriberAccounts)
      .where(
        and(
          eq(shared.subscriberAccounts.communityId, community.id),
          eq(shared.subscriberAccounts.email, bobEmail),
        ),
      );
    assert.equal(bobAccountAfter, undefined, "unsubscribe deletes the community member account");

    const [filler] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(
        and(
          eq(shared.waitlistSubscribers.waitlistId, waitlist.id),
          eq(shared.waitlistSubscribers.email, `filler-0-${suffix}@example.com`),
        ),
      )
      .limit(1);
    assert.ok(filler);
    const oneClick = await fetch(
      `${base}/api/public/waitlists/unsubscribe/one-click?token=${filler.unsubscribeToken}`,
      { method: "POST" },
    );
    assert.equal(oneClick.status, 200);
    assert.match(await oneClick.text(), /Unsubscribed/);
    const [fillerAfter] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.id, filler.id));
    assert.equal(fillerAfter.status, "unsubscribed");

    // ── Validation: a missing email is rejected ──────────────────────────
    const invalid = await post(`/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/subscribe`, {
      values: { name: "No email" },
    });
    assert.equal(invalid.status, 400);

    // ── Deleting the account also delists the waitlist signup ────────────
    const wrongConfirm = await fetch(`${base}${memberPath}/account`, {
      method: "DELETE",
      headers: { "content-type": "application/json", cookie: reloginCookie },
      body: JSON.stringify({ confirm: `not-${aliceEmail}` }),
    });
    assert.equal(wrongConfirm.status, 400, "deletion requires the account email");

    const deleted = await fetch(`${base}${memberPath}/account`, {
      method: "DELETE",
      headers: { "content-type": "application/json", cookie: reloginCookie },
      body: JSON.stringify({ confirm: aliceEmail }),
    });
    assert.equal(deleted.status, 200);
    assert.equal((await get(memberPath, reloginCookie)).status, 401, "deletion ends the session");

    const [accountAfterDelete] = await db
      .select()
      .from(shared.subscriberAccounts)
      .where(
        and(
          eq(shared.subscriberAccounts.communityId, community.id),
          eq(shared.subscriberAccounts.email, aliceEmail),
        ),
      );
    assert.equal(accountAfterDelete, undefined, "the member account is deleted");

    const [signupAfterDelete] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(
        and(
          eq(shared.waitlistSubscribers.waitlistId, waitlist.id),
          eq(shared.waitlistSubscribers.email, aliceEmail),
        ),
      );
    assert.equal(signupAfterDelete, undefined, "the waitlist signup is delisted");
  } finally {
    if (secondProjectId) {
      await db
        .delete(shared.projects)
        .where(eq(shared.projects.id, secondProjectId))
        .catch(() => {});
    }
    if (projectId) {
      await db.delete(shared.projects).where(eq(shared.projects.id, projectId)).catch(() => {});
    }
    if (emails.length > 0) {
      await db
        .delete(shared.subscriberAccounts)
        .where(inArray(shared.subscriberAccounts.email, emails))
        .catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
