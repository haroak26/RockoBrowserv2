import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// No mail transport: publishing an update must not wait on email. The AI
// classifier is fire-and-forget, so keep it off to avoid racing teardown.
process.env.RESEND_API_KEY = "";
process.env.LIQUID_API_KEY = "";
process.env.CLOUDFLARE_API_TOKEN = "";

const hasDb = Boolean(process.env.DATABASE_URL);

test("the workspace owner can publish updates before a community launches", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerCommunityRoutes },
    { registerWaitlistRoutes },
    { db },
    { eq },
    shared,
    { storage },
    { ensureCommunitySchema },
    { normalizeCommunityConfig },
  ] = await Promise.all([
    import("express"),
    import("../routes/communities"),
    import("../routes/waitlists"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../storage"),
    import("../lib/community/schema"),
    import("@shared/community"),
  ]);

  await ensureCommunitySchema();

  const ownerId = randomUUID();
  const viewerId = randomUUID();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ownerEmail = `prelaunch-owner-${suffix}@example.test`;
  const viewerEmail = `prelaunch-viewer-${suffix}@example.test`;

  await db.insert(shared.users).values([
    {
      id: ownerId,
      publicId: `prelaunch-${suffix}`,
      username: `prelaunch-${suffix}`,
      email: ownerEmail,
      password: "test-only",
    },
    {
      id: viewerId,
      publicId: `prelaunch-viewer-${suffix}`,
      username: `prelaunch-viewer-${suffix}`,
      email: viewerEmail,
      password: "test-only",
    },
  ]);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const viewer = req.headers["x-test-user"] === "viewer";
    (req as unknown as { user: unknown }).user = {
      id: viewer ? viewerId : ownerId,
      email: viewer ? viewerEmail : ownerEmail,
      username: viewer ? `prelaunch-viewer-${suffix}` : `prelaunch-${suffix}`,
      displayName: viewer ? "Pre-launch Viewer" : "Pre-launch Owner",
    };
    next();
  });
  registerCommunityRoutes(app);
  registerWaitlistRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let projectId: string | undefined;
  try {
    const project = await storage.createProject(ownerId, {
      name: `Pre-launch ${suffix}`,
      slug: `prelaunch-${suffix}`,
    });
    projectId = project.id;
    await storage.createProjectMember(project.id, {
      email: viewerEmail,
      role: "viewer",
      userId: viewerId,
      status: "active",
    });

    // The stored config asks for a public, writable board. Before launch the
    // effective config still hides it and turns member posting off, but the
    // workspace owner must keep the ability to publish updates.
    const communitySlug = `prelaunch-community-${suffix}`;
    const [community] = await db
      .insert(shared.communities)
      .values({
        projectId: project.id,
        name: `Pre-launch ${suffix}`,
        slug: communitySlug,
        status: "published",
        config: normalizeCommunityConfig(
          { visibility: "public", membersCanPost: true },
          `Pre-launch ${suffix}`,
        ),
        launchedAt: null,
        publishedAt: new Date(),
      })
      .returning();

    const accessRes = await fetch(`${base}/api/communities/${communitySlug}/access`);
    assert.equal(accessRes.status, 200);
    const access = (await accessRes.json()) as {
      canWrite: boolean;
      member: boolean;
      canView: boolean;
    };
    assert.equal(access.canWrite, true);
    assert.equal(access.member, true);
    assert.equal(access.canView, true);

    const boardRes = await fetch(`${base}/api/communities/${communitySlug}`);
    assert.equal(boardRes.status, 200);
    const board = (await boardRes.json()) as {
      community: { launchedAt: string | null; config: { visibility: string; membersCanPost: boolean } };
    };
    assert.equal(board.community.launchedAt, null);
    assert.equal(board.community.config.visibility, "private");
    assert.equal(board.community.config.membersCanPost, false);

    const viewerLaunch = await fetch(`${base}/api/communities/mine/launch`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "viewer" },
      body: JSON.stringify({ projectId: project.id }),
    });
    assert.equal(viewerLaunch.status, 403, "viewers cannot launch a community");

    const viewerSave = await fetch(`${base}/api/communities/mine`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-test-user": "viewer" },
      body: JSON.stringify({
        projectId: project.id,
        name: `Hijacked ${suffix}`,
        slug: communitySlug,
        config: normalizeCommunityConfig({}, `Hijacked ${suffix}`),
      }),
    });
    assert.equal(viewerSave.status, 403, "viewers cannot save community settings");

    const viewerPost = await fetch(`${base}/api/communities/${communitySlug}/posts`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "viewer" },
      body: JSON.stringify({ title: "Viewer post", tag: "Question" }),
    });
    assert.equal(viewerPost.status, 403, "viewers cannot post through their product identity");

    const publishRes = await fetch(`${base}/api/communities/${communitySlug}/posts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "What we are shipping next",
        body: "A pre-launch update for the early members.",
        tag: "Question",
      }),
    });
    assert.equal(publishRes.status, 201);
    const published = (await publishRes.json()) as { post: { title: string } };
    assert.equal(published.post.title, "What we are shipping next");

    const [row] = await db
      .select()
      .from(shared.communityPosts)
      .where(eq(shared.communityPosts.communityId, community.id));
    assert.ok(row, "the update should be stored on the pre-launch board");
    assert.equal(row.createdBy, ownerId);

    // A future scheduled update is stored but must stay out of the board until
    // its moment passes; a past one is live immediately.
    const scheduledTitle = `Scheduled ${suffix}`;
    const scheduledRes = await fetch(`${base}/api/communities/${communitySlug}/posts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: scheduledTitle,
        body: "This should stay hidden for now.",
        tag: "Update",
        scheduledAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      }),
    });
    assert.equal(scheduledRes.status, 201);
    const scheduled = (await scheduledRes.json()) as {
      post: { title: string; scheduledAt: string | null };
    };
    assert.equal(scheduled.post.title, scheduledTitle);
    assert.ok(scheduled.post.scheduledAt, "the schedule should round-trip to the client");

    const hiddenBoardRes = await fetch(`${base}/api/communities/${communitySlug}`);
    const hiddenBoard = (await hiddenBoardRes.json()) as { posts: { title: string }[] };
    assert.ok(
      !hiddenBoard.posts.some((post) => post.title === scheduledTitle),
      "a future scheduled post must not appear on the board",
    );

    const liveTitle = `Live ${suffix}`;
    const liveRes = await fetch(`${base}/api/communities/${communitySlug}/posts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: liveTitle,
        body: "This one is due.",
        tag: "Update",
        scheduledAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    });
    assert.equal(liveRes.status, 201);

    const liveBoardRes = await fetch(`${base}/api/communities/${communitySlug}`);
    const liveBoard = (await liveBoardRes.json()) as { posts: { title: string }[] };
    assert.ok(
      liveBoard.posts.some((post) => post.title === liveTitle),
      "a due scheduled post should appear on the board",
    );
    assert.ok(
      !liveBoard.posts.some((post) => post.title === scheduledTitle),
      "the still-future post stays hidden",
    );
  } finally {
    server.close();
    if (projectId) await db.delete(shared.projects).where(eq(shared.projects.id, projectId));
    await db.delete(shared.users).where(eq(shared.users.id, ownerId));
    await db.delete(shared.users).where(eq(shared.users.id, viewerId));
  }
});
