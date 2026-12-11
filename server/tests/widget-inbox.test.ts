import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Drives the widget owner API against the real routes and database: deploys
 * (creates) the widget, collects public submissions and an open beacon, lists
 * the inbox, flips a note to triaged and deletes another — asserting the
 * counts on both the inbox and the widget stay in step. Everything created
 * here is deleted in `finally`.
 */
test("widget inbox collects, triages and deletes submissions", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { default: session },
    { attachSessionUser },
    { registerWidgetRoutes },
    { db },
    { eq },
    shared,
    { storage },
  ] = await Promise.all([
    import("express"),
    import("express-session"),
    import("../auth"),
    import("../routes/widgets"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../storage"),
  ]);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const user = await storage.createUser({
    username: `widget-${suffix}`,
    email: `widget-${suffix}@example.com`,
    password: "widget-inbox-test",
    emailVerified: true,
  });

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "widget-inbox-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  /* Simulates a signed-in owner: every request carries their session. */
  app.use((req, _res, next) => {
    (req.session as { userId?: string }).userId = user.id;
    next();
  });
  app.use(attachSessionUser);
  registerWidgetRoutes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let projectId: string | undefined;

  const json = (path: string, init?: RequestInit) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      redirect: "manual",
    });

  try {
    const project = await storage.createProject(user.id, {
      name: `Widget inbox ${suffix}`,
      slug: `widget-inbox-${suffix}`,
    });
    projectId = project.id;

    // The dashboard's first visit creates the widget — off by default.
    const mine = await json(`/api/widgets/mine?projectId=${project.id}`);
    assert.equal(mine.status, 200);
    const mineBody = (await mine.json()) as { widget: { embedKey: string; status: string } };
    const key = mineBody.widget.embedKey;
    assert.match(key, /^wk_[a-f0-9]{24}$/);
    assert.equal(mineBody.widget.status, "disabled");

    // A disabled widget must not render or accept anything, old snippet or not.
    const disabledConfig = await json(`/api/public/widgets/${key}/config`);
    assert.equal(disabledConfig.status, 404);
    const disabledOpen = await json(`/api/public/widgets/${key}/open`, {
      method: "POST",
      body: "{}",
    });
    assert.equal(disabledOpen.status, 404);
    const disabledSubmit = await json(`/api/public/widgets/${key}/submissions`, {
      method: "POST",
      body: JSON.stringify({ message: "Should be refused." }),
    });
    assert.equal(disabledSubmit.status, 404);

    // Enabling hands out the snippet: disabled → pending, and it is idempotent.
    const enable = await json(`/api/widgets/mine/enable`, {
      method: "POST",
      body: JSON.stringify({ projectId: project.id }),
    });
    assert.equal(enable.status, 200);
    const enableBody = (await enable.json()) as { widget: { status: string } };
    assert.equal(enableBody.widget.status, "pending");
    const enableAgain = await json(`/api/widgets/mine/enable`, {
      method: "POST",
      body: JSON.stringify({ projectId: project.id }),
    });
    const enableAgainBody = (await enableAgain.json()) as { widget: { status: string } };
    assert.equal(enableAgainBody.widget.status, "pending");

    // A visitor opens the panel: the first beacon flips the install to connected.
    const open = await json(`/api/public/widgets/${key}/open`, { method: "POST", body: "{}" });
    assert.equal(open.status, 200);
    const openBody = (await open.json()) as { firstOpen: boolean; status: string };
    assert.equal(openBody.firstOpen, true);
    assert.equal(openBody.status, "connected");

    // Enabling a connected widget never pushes it back to pending.
    const enableConnected = await json(`/api/widgets/mine/enable`, {
      method: "POST",
      body: JSON.stringify({ projectId: project.id }),
    });
    const enableConnectedBody = (await enableConnected.json()) as { widget: { status: string } };
    assert.equal(enableConnectedBody.widget.status, "connected");

    const submit = (body: unknown) =>
      json(`/api/public/widgets/${key}/submissions`, {
        method: "POST",
        body: JSON.stringify(body),
      });

    const first = await submit({ stack: "Bug", message: "The save button loops forever." });
    assert.equal(first.status, 200);
    const second = await submit({ title: "Dark mode", message: "Please add dark mode." });
    assert.equal(second.status, 200);
    const invalid = await submit({ message: "   " });
    assert.equal(invalid.status, 400);

    // Widget notes write the single 2.0 feedback object.
    const items = await db
      .select()
      .from(shared.feedbackItems)
      .where(eq(shared.feedbackItems.workspaceId, project.id));
    assert.equal(items.length, 2);
    const darkItem = items.find((item) => item.title === "Dark mode");
    assert.ok(darkItem);
    assert.equal(darkItem.body, "Please add dark mode.");
    assert.equal(darkItem.kind, "idea");
    const bugItem = items.find((item) => item.title === "The save button loops forever.");
    assert.ok(bugItem);
    assert.equal(bugItem.kind, "bug");

    // The inbox lists newest first with truthful filter counts.
    const inbox = await json(`/api/widgets/mine/submissions?projectId=${project.id}`);
    assert.equal(inbox.status, 200);
    const inboxBody = (await inbox.json()) as {
      submissions: { id: string; stack: string; status: string; message: string }[];
      counts: { total: number; new: number };
    };
    assert.equal(inboxBody.counts.total, 2);
    assert.equal(inboxBody.counts.new, 2);
    assert.equal(inboxBody.submissions.length, 2);
    assert.equal(inboxBody.submissions[0].message, "Please add dark mode.");
    assert.equal(inboxBody.submissions[1].stack, "Bug");
    assert.equal(inboxBody.submissions[1].status, "new");

    const bugId = inboxBody.submissions[1].id;
    const darkId = inboxBody.submissions[0].id;

    // Triage: mark the bug note reviewed.
    const triage = await json(`/api/widgets/mine/submissions/${bugId}`, {
      method: "PATCH",
      body: JSON.stringify({ projectId: project.id, status: "triaged" }),
    });
    assert.equal(triage.status, 200);
    const triageBody = (await triage.json()) as { submission: { status: string } };
    assert.equal(triageBody.submission.status, "triaged");

    const afterTriage = await json(`/api/widgets/mine/submissions?projectId=${project.id}`);
    const afterTriageBody = (await afterTriage.json()) as {
      counts: { total: number; new: number };
    };
    assert.equal(afterTriageBody.counts.total, 2);
    assert.equal(afterTriageBody.counts.new, 1);

    // A bad status and a foreign id are rejected, not applied.
    const badStatus = await json(`/api/widgets/mine/submissions/${bugId}`, {
      method: "PATCH",
      body: JSON.stringify({ projectId: project.id, status: "done" }),
    });
    assert.equal(badStatus.status, 400);
    const missing = await json(`/api/widgets/mine/submissions/00000000-0000-0000-0000-000000000000`, {
      method: "PATCH",
      body: JSON.stringify({ projectId: project.id, status: "triaged" }),
    });
    assert.equal(missing.status, 404);

    // Deleting keeps the lifetime counter in step with the inbox.
    const removed = await json(`/api/widgets/mine/submissions/${darkId}?projectId=${project.id}`, {
      method: "DELETE",
    });
    assert.equal(removed.status, 200);

    const [widgetRow] = await db
      .select()
      .from(shared.widgets)
      .where(eq(shared.widgets.projectId, project.id));
    assert.equal(widgetRow.submissionCount, 1);

    const finalInbox = await json(`/api/widgets/mine/submissions?projectId=${project.id}`);
    const finalBody = (await finalInbox.json()) as {
      submissions: { id: string }[];
      counts: { total: number; new: number };
    };
    assert.equal(finalBody.counts.total, 1);
    assert.equal(finalBody.counts.new, 0);
    assert.equal(finalBody.submissions[0].id, bugId);
  } finally {
    if (projectId) {
      await db.delete(shared.projects).where(eq(shared.projects.id, projectId)).catch(() => {});
    }
    await storage.deleteUser(user.id).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
