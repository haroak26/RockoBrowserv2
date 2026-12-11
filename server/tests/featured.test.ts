import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const hasDb = Boolean(process.env.DATABASE_URL);

test("featured launches save, list publicly and respect the plan limit", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser, attachSessionSubscriber },
    { registerFeaturedRoutes },
    { db },
    { eq },
    shared,
    { ensureFeaturedSchema },
    { storage },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/featured"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/featured/schema"),
    import("../storage"),
  ]);

  await ensureFeaturedSchema();

  const ownerId = randomUUID();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(shared.users).values({
    id: ownerId,
    publicId: `featured-${suffix}`,
    username: `featured-${suffix}`,
    email: `featured-${suffix}@example.test`,
    password: "test-only",
  });

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "featured-test",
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
      email: `featured-${suffix}@example.test`,
      username: `featured-${suffix}`,
      displayName: `Featured ${suffix}`,
    };
    next();
  });
  registerFeaturedRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let projectId: string | undefined;
  try {
    const project = await storage.createProject(ownerId, {
      name: `Featured ${suffix}`,
      slug: `featured-${suffix}`,
    });
    projectId = project.id;

    const waitlist = (slug: string, name: string) =>
      db
        .insert(shared.waitlists)
        .values({
          projectId: project.id,
          name,
          slug,
          template: "round",
          status: "published",
          config: {},
          publishedAt: new Date(),
        })
        .returning();

    const [first] = await waitlist(`featured-wl-${suffix}`, "First list");

    const emptyFeed = await fetch(`${base}/api/featured`);
    assert.equal(emptyFeed.status, 200);
    assert.deepEqual((await emptyFeed.json()) as { launches: unknown[] }, { launches: [] });

    const mine = await fetch(`${base}/api/featured/mine?projectId=${project.id}`);
    assert.equal(mine.status, 200);
    const mineBody = (await mine.json()) as {
      enabled: boolean;
      limit: number | "unlimited";
      waitlists: { id: string; launch: unknown }[];
    };
    assert.equal(mineBody.enabled, false);
    assert.equal(mineBody.limit, 1);
    assert.equal(mineBody.waitlists.length, 1);
    assert.equal(mineBody.waitlists[0].launch, null);

    const enable = await fetch(`${base}/api/featured/mine`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: project.id, enabled: true }),
    });
    assert.equal(enable.status, 200);

    const saveLaunch = await fetch(`${base}/api/featured/mine/${first.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Early access to Acme",
        description: "The fastest way to try Acme before launch.",
        usersNeeded: 50,
        imageUrls: ["https://example.test/launch.png"],
      }),
    });
    assert.equal(saveLaunch.status, 200);

    const feed = await fetch(`${base}/api/featured`);
    assert.equal(feed.status, 200);
    const feedBody = (await feed.json()) as {
      launches: {
        id: string;
        title: string;
        description: string;
        usersNeeded: number;
        joined: number;
        votes: number;
        comments: number;
        imageUrls: string[];
        waitlistId: string;
      }[];
    };
    assert.equal(feedBody.launches.length, 1);
    assert.equal(feedBody.launches[0].title, "Early access to Acme");
    assert.equal(feedBody.launches[0].usersNeeded, 50);
    assert.equal(feedBody.launches[0].joined, 0);
    assert.equal(feedBody.launches[0].votes, 0);
    assert.equal(feedBody.launches[0].comments, 0);
    assert.deepEqual(feedBody.launches[0].imageUrls, ["https://example.test/launch.png"]);
    assert.equal(feedBody.launches[0].waitlistId, first.id);

    const launchId = feedBody.launches[0].id;
    const vote = await fetch(`${base}/api/featured/${launchId}/vote`, { method: "POST" });
    assert.equal(vote.status, 200);
    assert.deepEqual((await vote.json()) as { votes: number; voted: boolean }, {
      votes: 1,
      voted: true,
    });

    const unvote = await fetch(`${base}/api/featured/${launchId}/vote`, {
      method: "DELETE",
    });
    assert.equal(unvote.status, 200);
    assert.deepEqual((await unvote.json()) as { votes: number; voted: boolean }, {
      votes: 0,
      voted: false,
    });

    const revote = await fetch(`${base}/api/featured/${launchId}/vote`, { method: "POST" });
    assert.equal(revote.status, 200);
    assert.deepEqual((await revote.json()) as { votes: number; voted: boolean }, {
      votes: 1,
      voted: true,
    });

    const comment = await fetch(`${base}/api/featured/${launchId}/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: "Excited for this." }),
    });
    assert.equal(comment.status, 201);

    const comments = await fetch(`${base}/api/featured/${launchId}/comments`);
    const commentsBody = (await comments.json()) as {
      comments: { body: string; authorName: string }[];
    };
    assert.equal(commentsBody.comments.length, 1);
    assert.equal(commentsBody.comments[0].body, "Excited for this.");

    const engageFeed = await fetch(`${base}/api/featured`);
    const engageBody = (await engageFeed.json()) as {
      launches: { votes: number; comments: number }[];
    };
    assert.equal(engageBody.launches[0].votes, 1);
    assert.equal(engageBody.launches[0].comments, 1);

    const unlimited = await fetch(`${base}/api/featured/mine/${first.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Early access to Acme",
        description: "The fastest way to try Acme before launch.",
        usersNeeded: 0,
        imageUrls: [],
      }),
    });
    assert.equal(unlimited.status, 200);
    const unlimitedFeed = await fetch(`${base}/api/featured`);
    const unlimitedBody = (await unlimitedFeed.json()) as {
      launches: { usersNeeded: number }[];
    };
    assert.equal(unlimitedBody.launches[0].usersNeeded, 0);

    const choices = await fetch(`${base}/api/featured/choices`);
    assert.equal(choices.status, 200);
    const choicesBody = (await choices.json()) as {
      workspaces: { waitlists: { id: string; launch: { id: string } | null }[] }[];
    };
    assert.equal(choicesBody.workspaces.length, 1);
    assert.equal(choicesBody.workspaces[0].waitlists[0].launch?.id, launchId);

    const [second] = await waitlist(`featured-wl2-${suffix}`, "Second list");
    const overLimit = await fetch(`${base}/api/featured/mine/${second.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Second launch",
        description: "",
        usersNeeded: 100,
      }),
    });
    assert.equal(overLimit.status, 403);

    const remove = await fetch(
      `${base}/api/featured/mine/${first.id}?projectId=${project.id}`,
      { method: "DELETE" },
    );
    assert.equal(remove.status, 200);
    const emptyAgain = await fetch(`${base}/api/featured`);
    assert.deepEqual((await emptyAgain.json()) as { launches: unknown[] }, { launches: [] });
  } finally {
    server.close();
    if (projectId) {
      await db.delete(shared.featuredSettings).where(eq(shared.featuredSettings.projectId, projectId));
      await db.delete(shared.projects).where(eq(shared.projects.id, projectId));
    }
    await db.delete(shared.users).where(eq(shared.users.id, ownerId));
  }
});
