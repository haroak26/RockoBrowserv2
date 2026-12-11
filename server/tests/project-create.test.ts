import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const hasDb = Boolean(process.env.DATABASE_URL);

test("manual project creation persists the copy and brand colour", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerRemainingRoutes },
    { db },
    { eq },
    shared,
    { ensureProjectBrandSchema, ensureProjectRewardsSchema, ensureProjectStageSchema },
    { ensureCommunitySchema },
  ] = await Promise.all([
    import("express"),
    import("../routes/remaining"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/project/schema"),
    import("../lib/community/schema"),
  ]);

  await ensureProjectBrandSchema();
  await ensureProjectStageSchema();
  await ensureProjectRewardsSchema();
  await ensureCommunitySchema();

  const ownerId = randomUUID();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(shared.users).values({
    id: ownerId,
    publicId: `create-${suffix}`,
    username: `create-${suffix}`,
    email: `create-${suffix}@example.test`,
    password: "test-only",
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = { id: ownerId };
    next();
  });
  registerRemainingRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const name = `Manual ${suffix}`;
    const res = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        tagline: "A short tagline",
        description: "A short description.",
        brandColor: "#ABC",
      }),
    });
    const json = await res.json();
    assert.equal(res.status, 201);
    assert.equal(json.name, name);
    assert.equal(json.tagline, "A short tagline");
    assert.equal(json.description, "A short description.");
    assert.equal(json.brandColor, "#aabbcc");

    const [row] = await db
      .select()
      .from(shared.projects)
      .where(eq(shared.projects.id, json.id));
    assert.equal(row.brandColor, "#aabbcc");

    const [community] = await db
      .select()
      .from(shared.communities)
      .where(eq(shared.communities.projectId, json.id));
    assert.ok(community, "project creation should create its community");
    assert.equal(community.status, "published");
    assert.ok(community.publishedAt, "the community should be live immediately");
  } finally {
    await db.delete(shared.projects).where(eq(shared.projects.ownerId, ownerId));
    await db.delete(shared.users).where(eq(shared.users.id, ownerId));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
