import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// No mail transport: the go-live ceremony posts a changelog entry and touches
// the database only, so the test must never try to send anything.
process.env.RESEND_API_KEY = "";

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Two-stage lifecycle against the real routes and database: Collect → Live
 * stamps `graduatedAt` once, posts a single "We're live" changelog entry, and
 * moving back to Collect keeps the stamp, the entry and all data.
 */
test("the two-stage lifecycle goes live once and stays reversible", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerRemainingRoutes },
    { storage },
    { db },
    { and, eq },
    shared,
    { ensureProjectBrandSchema, ensureProjectRewardsSchema, ensureProjectStageSchema },
    { ensureCommunitySchema },
  ] = await Promise.all([
    import("express"),
    import("../routes/remaining"),
    import("../storage"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/project/schema"),
    import("../lib/community/schema"),
  ]);

  await ensureProjectStageSchema();
  await ensureProjectBrandSchema();
  await ensureProjectRewardsSchema();
  await ensureCommunitySchema();

  const ownerId = randomUUID();
  let currentUser: { id: string } | null = { id: ownerId };
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // The changelog entry credits `users.id`, so the test owner must be a real
  // row (the FK is enforced by the database, not by the Drizzle schema).
  await db.insert(shared.users).values({
    id: ownerId,
    publicId: `lifecycle-${suffix}`,
    username: `lifecycle-${suffix}`,
    email: `lifecycle-${suffix}@example.test`,
    password: "test-only",
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = currentUser;
    next();
  });
  registerRemainingRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const project = await storage.createProject(ownerId, {
    name: `Lifecycle ${suffix}`,
    slug: `lifecycle-${suffix}`,
  });

  try {
    const [community] = await db
      .insert(shared.communities)
      .values({ projectId: project.id, name: "Lifecycle Community", slug: `lifecycle-community-${suffix}` })
      .returning();

    const patchStage = (stage: string) =>
      fetch(`${base}/api/projects/${project.id}/stage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage }),
      });

    // ── Collect starts with no go-live stamp ─────────────────────────────
    const before = await storage.getProjectById(project.id);
    assert.equal(before?.stage, "collect");
    assert.equal(before?.graduatedAt, null);

    // ── Go live stamps the date and publishes the ceremony once ──────────
    const first = await patchStage("live");
    assert.equal(first.status, 200);
    const firstBody = (await first.json()) as {
      stage: string;
      graduatedAt: string | null;
      role: string;
    };
    assert.equal(firstBody.stage, "live");
    assert.equal(firstBody.role, "owner");
    assert.ok(firstBody.graduatedAt, "going live stamps graduatedAt");

    const entriesForLive = async () =>
      db
        .select({ id: shared.communityChangelogEntries.id })
        .from(shared.communityChangelogEntries)
        .where(
          and(
            eq(shared.communityChangelogEntries.communityId, community.id),
            eq(shared.communityChangelogEntries.title, "We're live"),
          ),
        );

    const firstEntries = await entriesForLive();
    assert.equal(firstEntries.length, 1, "going live publishes one We're live entry");

    // ── Going live again is a no-op and keeps the stamp ──────────────────
    const second = await patchStage("live");
    assert.equal(second.status, 200);
    const secondBody = (await second.json()) as { graduatedAt: string | null };
    assert.equal(secondBody.graduatedAt, firstBody.graduatedAt);
    assert.equal((await entriesForLive()).length, 1);

    // ── Moving back to Collect keeps the stamp, data and entry ──────────
    const collect = await patchStage("collect");
    assert.equal(collect.status, 200);
    const collectBody = (await collect.json()) as {
      stage: string;
      graduatedAt: string | null;
    };
    assert.equal(collectBody.stage, "collect");
    assert.equal(collectBody.graduatedAt, firstBody.graduatedAt);

    // ── Going live again never moves the founding date or duplicates ────
    const third = await patchStage("live");
    assert.equal(third.status, 200);
    const thirdBody = (await third.json()) as { stage: string; graduatedAt: string | null };
    assert.equal(thirdBody.stage, "live");
    assert.equal(thirdBody.graduatedAt, firstBody.graduatedAt);
    assert.equal((await entriesForLive()).length, 1);

    // ── The retired stages are rejected ─────────────────────────────────
    for (const retired of ["preview", "production"]) {
      const invalid = await patchStage(retired);
      assert.equal(invalid.status, 400, `${retired} is no longer a stage`);
    }

    // ── Only owners and admins may change the stage ─────────────────────
    currentUser = { id: randomUUID() };
    const denied = await patchStage("collect");
    assert.equal(denied.status, 403);
    currentUser = null;
    const unauthenticated = await patchStage("collect");
    assert.equal(unauthenticated.status, 401);
  } finally {
    await storage.deleteProject(project.id).catch(() => {});
    await db.delete(shared.users).where(eq(shared.users.id, ownerId)).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
