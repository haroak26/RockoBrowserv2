import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// No mail transport: launch admission writes rows and must not wait on email.
// The feedback classifier is fire-and-forget, so keep it off to avoid racing
// teardown.
process.env.RESEND_API_KEY = "";
process.env.LIQUID_API_KEY = "";
process.env.CLOUDFLARE_API_TOKEN = "";

const hasDb = Boolean(process.env.DATABASE_URL);

test("launching a community admits the on_launch queue once", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser, attachSessionSubscriber },
    { registerWaitlistRoutes },
    { registerCommunityRoutes },
    { db },
    { eq, inArray },
    shared,
    { ensureCommunitySchema },
    { ensureWaitlistSchema },
    { storage },
    { normalizeCommunityConfig },
    { normalizeWaitlistConfig },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/waitlists"),
    import("../routes/communities"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/community/schema"),
    import("../lib/waitlist/schema"),
    import("../storage"),
    import("@shared/community"),
    import("@shared/waitlist"),
  ]);

  await ensureWaitlistSchema();
  await ensureCommunitySchema();

  const ownerId = randomUUID();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(shared.users).values({
    id: ownerId,
    publicId: `launch-${suffix}`,
    username: `launch-${suffix}`,
    email: `launch-${suffix}@example.test`,
    password: "test-only",
  });

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "community-launch-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.use(attachSessionUser);
  app.use(attachSessionSubscriber);
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = {
      id: ownerId,
      email: `launch-${suffix}@example.test`,
      username: `launch-${suffix}`,
      displayName: `Launch ${suffix}`,
    };
    next();
  });
  registerWaitlistRoutes(app);
  registerCommunityRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let projectId: string | undefined;
  try {
    const project = await storage.createProject(ownerId, {
      name: `Launch ${suffix}`,
      slug: `launch-${suffix}`,
    });
    projectId = project.id;

    const [community] = await db
      .insert(shared.communities)
      .values({
        projectId: project.id,
        name: `Launch ${suffix}`,
        slug: `launch-community-${suffix}`,
        config: normalizeCommunityConfig({ approval: "on_launch" }, `Launch ${suffix}`),
        status: "published",
        publishedAt: new Date(),
      })
      .returning();

    const waitlistSlug = `launch-wl-${suffix}`;
    const [waitlist] = await db
      .insert(shared.waitlists)
      .values({
        projectId: project.id,
        name: `Launch ${suffix}`,
        slug: waitlistSlug,
        template: "round",
        status: "published",
        communityId: community.id,
        config: normalizeWaitlistConfig({}, "round", `Launch ${suffix}`),
        publishedAt: new Date(),
      })
      .returning();

    const makeSubscriber = (index: number, status: string) => ({
      waitlistId: waitlist.id,
      email: `launch-${index}-${suffix}@example.test`,
      name: `Member ${index}`,
      position: index + 1,
      referralCode: `L${index}${suffix.replace(/[^a-z0-9]/gi, "").slice(0, 10)}`,
      status,
      confirmedAt: status === "confirmed" ? new Date() : null,
      confirmToken: `token-${index}-${suffix}`,
      confirmTokenExpiresAt: new Date(Date.now() + 48 * 3600_000),
      unsubscribeToken: randomUUID(),
      communityStatus: "pending",
    });

    const seeded = await db
      .insert(shared.waitlistSubscribers)
      .values([makeSubscriber(1, "confirmed"), makeSubscriber(2, "confirmed")])
      .returning();

    const launch = await fetch(`${base}/api/communities/mine/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: project.id }),
    });
    assert.equal(launch.status, 200);
    const body = (await launch.json()) as { admitted: number; alreadyLaunched: boolean };
    assert.equal(body.admitted, 2);
    assert.equal(body.alreadyLaunched, false);

    const approved = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(inArray(shared.waitlistSubscribers.id, seeded.map((row) => row.id)));
    assert.ok(approved.every((row) => row.communityStatus === "approved"));
    assert.ok(approved.every((row) => row.communityJoinedAt));

    const [launchedCommunity] = await db
      .select()
      .from(shared.communities)
      .where(eq(shared.communities.id, community.id));
    assert.ok(launchedCommunity.launchedAt);
    const launchedConfig = normalizeCommunityConfig(
      launchedCommunity.config,
      launchedCommunity.name,
    );
    assert.equal(launchedConfig.visibility, "public");
    assert.equal(launchedConfig.membersCanPost, true);

    // After launch the team's in-app writer publishes a normal post with a
    // configured tag; the pre-launch-only "Update" tag is no longer accepted.
    const postRes = await fetch(`${base}/api/communities/${community.slug}/posts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Launch day",
        body: "The community is live.",
        tag: "Question",
      }),
    });
    assert.equal(postRes.status, 201);
    const createdPost = (await postRes.json()) as { post: { title: string; tag: string } };
    assert.equal(createdPost.post.title, "Launch day");
    assert.equal(createdPost.post.tag, "Question");

    const legacyUpdateRes = await fetch(`${base}/api/communities/${community.slug}/posts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Stale update", tag: "Update" }),
    });
    assert.equal(legacyUpdateRes.status, 400);

    // A confirmation after launch joins immediately because the doors are open.
    const [late] = await db
      .insert(shared.waitlistSubscribers)
      .values(makeSubscriber(3, "pending"))
      .returning();
    const confirm = await fetch(
      `${base}/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: late.confirmToken }),
      },
    );
    assert.equal(confirm.status, 200);
    const confirmBody = (await confirm.json()) as { community?: { status: string } };
    assert.equal(confirmBody.community?.status, "approved");

    const [lateRow] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.id, late.id));
    assert.equal(lateRow.communityStatus, "approved");

    // Manual review keeps its queue even when the community is launched again.
    await db
      .update(shared.communities)
      .set({
        config: normalizeCommunityConfig({ approval: "manual" }, `Launch ${suffix}`),
      })
      .where(eq(shared.communities.id, community.id));
    const [manual] = await db
      .insert(shared.waitlistSubscribers)
      .values(makeSubscriber(4, "confirmed"))
      .returning();
    const relaunch = await fetch(`${base}/api/communities/mine/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: project.id }),
    });
    assert.equal(relaunch.status, 200);
    const relaunchBody = (await relaunch.json()) as {
      admitted: number;
      alreadyLaunched: boolean;
    };
    assert.equal(relaunchBody.admitted, 0);
    assert.equal(relaunchBody.alreadyLaunched, true);
    const [manualRow] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.id, manual.id));
    assert.equal(manualRow.communityStatus, "pending");

    // A private board can explicitly keep the waitlist door open.
    await db
      .update(shared.communities)
      .set({
        config: normalizeCommunityConfig(
          { visibility: "private", approval: "on_join", allowWaitlistJoin: true },
          `Launch ${suffix}`,
        ),
      })
      .where(eq(shared.communities.id, community.id));
    const [openDoor] = await db
      .insert(shared.waitlistSubscribers)
      .values(makeSubscriber(5, "pending"))
      .returning();
    const openConfirm = await fetch(
      `${base}/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: openDoor.confirmToken }),
      },
    );
    assert.equal(openConfirm.status, 200);
    const openBody = (await openConfirm.json()) as { community?: { status: string } };
    assert.equal(openBody.community?.status, "approved");

    // Turning waitlist joining off keeps a private board closed to new people.
    await db
      .update(shared.communities)
      .set({
        config: normalizeCommunityConfig(
          { visibility: "private", approval: "on_join", allowWaitlistJoin: false },
          `Launch ${suffix}`,
        ),
      })
      .where(eq(shared.communities.id, community.id));
    const [closedDoor] = await db
      .insert(shared.waitlistSubscribers)
      .values(makeSubscriber(6, "pending"))
      .returning();
    const closedConfirm = await fetch(
      `${base}/api/public/workspaces/${project.slug}/waitlists/${waitlistSlug}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: closedDoor.confirmToken }),
      },
    );
    assert.equal(closedConfirm.status, 200);
    const closedBody = (await closedConfirm.json()) as { community?: { status: string } };
    assert.equal(closedBody.community?.status, "pending");
    const [closedRow] = await db
      .select()
      .from(shared.waitlistSubscribers)
      .where(eq(shared.waitlistSubscribers.id, closedDoor.id));
    assert.equal(closedRow.communityStatus, "pending");
  } finally {
    server.close();
    if (projectId) await db.delete(shared.projects).where(eq(shared.projects.id, projectId));
    await db.delete(shared.users).where(eq(shared.users.id, ownerId));
  }
});
