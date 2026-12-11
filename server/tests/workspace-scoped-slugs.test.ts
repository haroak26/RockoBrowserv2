import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

process.env.RESEND_API_KEY = "";

const hasDb = Boolean(process.env.DATABASE_URL);

test("the same waitlist slug can live in two workspaces", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerWaitlistRoutes },
    { db },
    { eq, inArray },
    shared,
    { ensureWaitlistSchema },
    { ensureCommunitySchema },
    { normalizeWaitlistConfig },
    { storage },
  ] = await Promise.all([
    import("express"),
    import("../routes/waitlists"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/waitlist/schema"),
    import("../lib/community/schema"),
    import("@shared/waitlist"),
    import("../storage"),
  ]);

  await ensureWaitlistSchema();
  await ensureCommunitySchema();

  const app = express();
  app.use(express.json());
  registerWaitlistRoutes(app);
  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectIds: string[] = [];

  try {
    const [first, second] = await Promise.all([
      storage.createProject(randomUUID(), {
        name: `Duplicate A ${suffix}`,
        slug: `duplicate-a-${suffix}`,
      }),
      storage.createProject(randomUUID(), {
        name: `Duplicate B ${suffix}`,
        slug: `duplicate-b-${suffix}`,
      }),
    ]);
    projectIds.push(first.id, second.id);

    await db.insert(shared.waitlists).values([
      {
        projectId: first.id,
        name: `Beta ${suffix} A`,
        slug: "beta",
        template: "round",
        status: "published",
        config: normalizeWaitlistConfig({}, "round", `Beta ${suffix} A`),
        publishedAt: new Date(),
      },
      {
        projectId: second.id,
        name: `Beta ${suffix} B`,
        slug: "beta",
        template: "round",
        status: "published",
        config: normalizeWaitlistConfig({}, "round", `Beta ${suffix} B`),
        publishedAt: new Date(),
      },
    ]);

    const firstRes = await fetch(
      `${base}/api/public/workspaces/${encodeURIComponent(first.slug)}/waitlists/beta`,
    );
    assert.equal(firstRes.status, 200);
    const firstBody = (await firstRes.json()) as { name: string; workspaceSlug: string };
    assert.equal(firstBody.name, `Beta ${suffix} A`);
    assert.equal(firstBody.workspaceSlug, first.slug);

    const secondRes = await fetch(
      `${base}/api/public/workspaces/${encodeURIComponent(second.slug)}/waitlists/beta`,
    );
    assert.equal(secondRes.status, 200);
    const secondBody = (await secondRes.json()) as { name: string; workspaceSlug: string };
    assert.equal(secondBody.name, `Beta ${suffix} B`);
    assert.equal(secondBody.workspaceSlug, second.slug);

    const missing = await fetch(
      `${base}/api/public/workspaces/${encodeURIComponent(first.slug)}/waitlists/not-a-page`,
    );
    assert.equal(missing.status, 404);

    // The old slug-only URL is ambiguous once two workspaces share it.
    const ambiguous = await fetch(`${base}/api/public/waitlists/beta`, {
      redirect: "manual",
    });
    assert.equal(ambiguous.status, 409);

    // A slug that still resolves to one workspace keeps old links working.
    const unique = await db
      .insert(shared.waitlists)
      .values({
        projectId: first.id,
        name: `Legacy ${suffix}`,
        slug: "legacy-beta",
        template: "round",
        status: "published",
        config: normalizeWaitlistConfig({}, "round", `Legacy ${suffix}`),
        publishedAt: new Date(),
      })
      .returning();
    const legacy = await fetch(`${base}/api/public/waitlists/legacy-beta`, {
      redirect: "manual",
    });
    assert.equal(legacy.status, 307);
    assert.match(
      legacy.headers.get("location") ?? "",
      new RegExp(`/api/public/workspaces/${first.slug}/waitlists/legacy-beta$`),
    );
    await db.delete(shared.waitlists).where(eq(shared.waitlists.id, unique[0].id));
  } finally {
    if (projectIds.length) {
      await db.delete(shared.projects).where(inArray(shared.projects.id, projectIds));
    }
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
