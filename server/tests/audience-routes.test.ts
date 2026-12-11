import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const hasDb = Boolean(process.env.DATABASE_URL);

test("audience routes return real health data and save settings", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerAudienceRoutes },
    { ensureAudienceSchema },
    { ensureWaitlistSchema },
    { db },
    { eq },
    shared,
    { storage },
  ] = await Promise.all([
    import("express"),
    import("../routes/audience"),
    import("../lib/audience/schema"),
    import("../lib/waitlist/schema"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../storage"),
  ]);

  await ensureWaitlistSchema();
  await ensureAudienceSchema();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const user = await storage.createUser({
    username: `audience-${suffix}`,
    email: `audience-${suffix}@example.com`,
    password: "not-used-in-this-test",
    emailVerified: true,
  });
  const project = await storage.createProject(user.id, {
    name: `Audience ${suffix}`,
    slug: `audience-${suffix}`,
  });

  let waitlistId: string | undefined;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as typeof req & { user: typeof user }).user = user;
    next();
  });
  registerAudienceRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const get = (path: string) => fetch(`${base}${path}`);
  const patch = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  try {
    const [waitlist] = await db
      .insert(shared.waitlists)
      .values({
        projectId: project.id,
        name: "Audience test",
        slug: `audience-${suffix}`,
        status: "published",
      })
      .returning();
    waitlistId = waitlist.id;

    await db.insert(shared.waitlistSubscribers).values([
      {
        waitlistId: waitlist.id,
        email: `deliverable-${suffix}@example.com`,
        name: "Deliverable Member",
        referralCode: `D${suffix}`.slice(0, 40),
        unsubscribeToken: randomUUID(),
        status: "confirmed",
        emailHealth: "deliverable",
        emailHealthReason: "accepted_email",
        emailHealthScore: 96,
        emailHealthCheckedAt: new Date(),
        emailEnrichment: { company: "Northstar Studio", provider: "Google Workspace" },
        emailEnrichedAt: new Date(),
      },
      {
        waitlistId: waitlist.id,
        email: `disposable-${suffix}@example.com`,
        name: "Disposable Member",
        referralCode: `X${suffix}`.slice(0, 40),
        unsubscribeToken: randomUUID(),
        status: "confirmed",
        emailHealth: "disposable",
        emailHealthReason: "disposable_mailbox",
        emailHealthScore: 20,
        emailHealthCheckedAt: new Date(),
      },
      {
        waitlistId: waitlist.id,
        email: `pending-${suffix}@example.com`,
        name: "Pending Member",
        referralCode: `P${suffix}`.slice(0, 40),
        unsubscribeToken: randomUUID(),
        status: "pending",
      },
    ]);

    const response = await get(`/api/audience?projectId=${project.id}`);
    assert.equal(response.status, 200);
    const payload = (await response.json()) as {
      settings: { checkDeliverability: boolean; enrichProfiles: boolean };
      counts: Record<string, number>;
      total: number;
      rows: Array<{ emailHealth?: unknown; health: string; enrichment: unknown }>;
    };
    assert.equal(payload.total, 3);
    assert.equal(payload.counts.all, 3);
    assert.equal(payload.counts.deliverable, 1);
    assert.equal(payload.counts.disposable, 1);
    assert.equal(payload.counts.unknown, 1);
    assert.equal(payload.settings.checkDeliverability, true);
    assert.equal(payload.settings.enrichProfiles, true);
    assert.equal(payload.rows.length, 3);
    const enriched = payload.rows.find((row) => row.health === "deliverable");
    assert.ok(enriched);
    assert.equal(
      (enriched.enrichment as { company?: string } | null)?.company,
      "Northstar Studio",
    );

    const filtered = await get(`/api/audience?projectId=${project.id}&health=disposable`);
    assert.equal(filtered.status, 200);
    const filteredPayload = (await filtered.json()) as {
      rows: Array<{ health: string }>;
      counts: Record<string, number>;
    };
    assert.equal(filteredPayload.rows.length, 1);
    assert.equal(filteredPayload.rows[0].health, "disposable");
    assert.equal(filteredPayload.counts.all, 3);

    const saved = await patch(`/api/audience/settings?projectId=${project.id}`, {
      flagRisky: false,
      enrichProfiles: false,
    });
    assert.equal(saved.status, 200);
    const savedPayload = (await saved.json()) as {
      settings: { flagRisky: boolean; enrichProfiles: boolean };
    };
    assert.equal(savedPayload.settings.flagRisky, false);
    assert.equal(savedPayload.settings.enrichProfiles, false);

    const after = await get(`/api/audience?projectId=${project.id}`);
    assert.equal(after.status, 200);
    const afterPayload = (await after.json()) as {
      settings: { flagRisky: boolean; enrichProfiles: boolean };
    };
    assert.equal(afterPayload.settings.flagRisky, false);
    assert.equal(afterPayload.settings.enrichProfiles, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (waitlistId) {
      await db
        .delete(shared.waitlistSubscribers)
        .where(eq(shared.waitlistSubscribers.waitlistId, waitlistId));
      await db.delete(shared.waitlists).where(eq(shared.waitlists.id, waitlistId));
    }
    await storage.deleteProject(project.id);
    await storage.deleteUser(user.id);
  }
});
