import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

process.env.RESEND_API_KEY = "re_test";

const hasDb = Boolean(process.env.DATABASE_URL);

test("broadcast html sanitises editor markup and keeps safe inline styles", async () => {
  const { sanitizeBroadcastHtml, resolveBroadcastHtml, resolveBroadcastText } =
    await import("../lib/broadcast/html");

  const safe = sanitizeBroadcastHtml(
    '<p>Hello <strong>world</strong><script>alert(1)</script><a href="javascript:alert(1)">bad</a></p>',
  );
  assert.match(safe, /<p style=/);
  assert.match(safe, /<strong style="font-weight:700">world<\/strong>/);
  assert.doesNotMatch(safe, /script|javascript:/);
  assert.match(safe, /<span style=[^>]*>bad<\/span>/);
  assert.equal(
    resolveBroadcastText("Hi {{first_name}} from {{workspace_name}}", {
      firstName: "Ada",
      email: "ada@example.com",
      workspaceName: "Acme",
    }),
    "Hi Ada from Acme",
  );
  assert.equal(
    resolveBroadcastHtml("<p>{{first_name}}</p>", {
      firstName: "Ada & Co",
      email: "ada@example.com",
      workspaceName: "Acme",
    }),
    "<p>Ada &amp; Co</p>",
  );
});

test("broadcast html tracks opens and clicks without wrapping unsubscribe", async () => {
  const { instrumentBroadcastEmail, verifyBroadcastClickSignature } = await import(
    "../lib/broadcast/tracking"
  );
  const html = instrumentBroadcastEmail(
    '<p><a href="https://example.com/read">Read</a></p><p><a href="https://example.com/unsubscribe?token=x">Unsubscribe</a></p></body>',
    "https://app.test",
    "token-1",
  );
  assert.match(
    html,
    /href="https:\/\/app\.test\/api\/public\/broadcasts\/click\?t=token-1&amp;url=https%3A%2F%2Fexample\.com%2Fread&amp;sig=[^"]+"/,
  );
  assert.match(html, /href="https:\/\/example\.com\/unsubscribe\?token=x"/);
  assert.match(html, /src="https:\/\/app\.test\/api\/public\/broadcasts\/open\?t=token-1"/);

  const signature = html.match(/click\?t=token-1&amp;url=[^"]+&amp;sig=([^"]+)"/)?.[1] ?? "";
  assert.ok(signature, "tracked links carry a signature");
  assert.equal(
    verifyBroadcastClickSignature("token-1", "https://example.com/read", signature),
    true,
  );
  assert.equal(
    verifyBroadcastClickSignature("token-1", "https://evil.example/phish", signature),
    false,
    "the signed target cannot be swapped for another host",
  );
});

test("broadcast email renders the body, CTA and unsubscribe link", async () => {
  const { buildBroadcastEmail } = await import("../emails/broadcast");
  const email = buildBroadcastEmail({
    brandName: "Acme <Beta>",
    subject: "A <quiet> update",
    preheader: "What's new",
    headline: "Hello Ada",
    bodyHtml: '<p>Big <strong>news</strong>.</p>',
    ctaLabel: "Take a look",
    ctaUrl: "https://example.com/update",
    unsubscribeUrl: "https://example.com/unsubscribe?token=x",
  });

  assert.equal(email.subject, "A <quiet> update");
  assert.ok(email.html.includes("Hello Ada"));
  assert.ok(email.html.includes("Big <strong>news</strong>"));
  assert.ok(email.html.includes("https://example.com/update"));
  assert.ok(email.html.includes("https://example.com/unsubscribe?token=x"));
  assert.ok(email.text.includes("Big news"));
  assert.ok(email.text.includes("Unsubscribe: https://example.com/unsubscribe?token=x"));
});

test("broadcast CRUD and Resend delivery run end to end", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { default: express },
    { registerBroadcastRoutes },
    { db, pool },
    { eq },
    shared,
    { ensureWaitlistSchema },
    { ensureCommunitySchema },
    { ensureBroadcastSchema },
  ] = await Promise.all([
    import("express"),
    import("../routes/broadcasts"),
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../lib/waitlist/schema"),
    import("../lib/community/schema"),
    import("../lib/broadcast/schema"),
  ]);

  await ensureWaitlistSchema();
  await ensureCommunitySchema();
  await ensureBroadcastSchema();

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const [user] = await db
    .insert(shared.users)
    .values({
      publicId: `u-${suffix}`,
      username: `broadcast-${suffix}`,
      email: `broadcast-${suffix}@example.com`,
      password: "not-used",
      emailVerified: true,
      onboardingStep: 99,
    })
    .returning();
  const [project] = await db
    .insert(shared.projects)
    .values({
      ownerId: user.id,
      name: `Broadcast Test ${suffix}`,
      slug: `broadcast-test-${suffix}`,
    })
    .returning();
  const [waitlist] = await db
    .insert(shared.waitlists)
    .values({
      projectId: project.id,
      createdBy: user.id,
      name: "Early access",
      slug: `early-${suffix}`,
      status: "published",
      publishedAt: new Date(),
    })
    .returning();
  const [subscriber] = await db
    .insert(shared.waitlistSubscribers)
    .values({
      waitlistId: waitlist.id,
      email: `ada-${suffix}@example.com`,
      name: "Ada Lovelace",
      status: "confirmed",
      confirmedAt: new Date(),
      referralCode: randomUUID().replace(/-/g, "").slice(0, 12),
      unsubscribeToken: randomUUID().replace(/-/g, ""),
    })
    .returning();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: typeof user }).user = user;
    next();
  });
  registerBroadcastRoutes(app);
  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const originalFetch = globalThis.fetch;
  const resendCalls: { url: string; body: any }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://api.resend.com")) {
      resendCalls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ id: `email_${resendCalls.length}` }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const createdRes = await fetch(`${base}/api/broadcasts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        subject: "Hello {{first_name}}",
        preheader: "A short note",
        headline: "Quick update",
        bodyHtml: "<p>Hi {{first_name}}, here is <strong>the news</strong>.</p>",
        ctaLabel: "Open",
        ctaUrl: "https://example.com/open",
        audience: { kind: "all" },
      }),
    });
    assert.equal(createdRes.status, 201);
    const created = (await createdRes.json()) as {
      broadcast: { id: string; status: string };
    };
    assert.equal(created.broadcast.status, "draft");

    const patchedRes = await fetch(`${base}/api/broadcasts/${created.broadcast.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ headline: "Updated headline" }),
    });
    assert.equal(patchedRes.status, 200);

    const sendRes = await fetch(`${base}/api/broadcasts/${created.broadcast.id}/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scheduledFor: null }),
    });
    assert.equal(sendRes.status, 202);

    let sentRow: typeof shared.broadcasts.$inferSelect | undefined;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      [sentRow] = await db
        .select()
        .from(shared.broadcasts)
        .where(eq(shared.broadcasts.id, created.broadcast.id));
      if (sentRow?.status === "sent" || sentRow?.status === "draft") break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    assert.equal(sentRow?.status, "sent");
    assert.equal(sentRow?.recipientCount, 1);
    assert.equal(resendCalls.length, 1);
    assert.equal(resendCalls[0].body.to[0], subscriber.email);
    assert.equal(resendCalls[0].body.subject, "Hello Ada");
    assert.match(resendCalls[0].body.html, /Hi Ada, here is <strong style="font-weight:700">the news<\/strong>/);
    assert.match(
      resendCalls[0].body.headers["List-Unsubscribe"],
      /api\/public\/waitlists\/unsubscribe\/one-click/,
    );

    const [recipientLog] = await db
      .select()
      .from(shared.broadcastRecipients)
      .where(eq(shared.broadcastRecipients.broadcastId, created.broadcast.id));
    assert.equal(recipientLog.status, "sent");
    assert.equal(recipientLog.email, subscriber.email);
    assert.ok(recipientLog.trackingToken);

    const immediateOpen = await fetch(
      `${base}/api/public/broadcasts/open?t=${recipientLog.trackingToken}`,
    );
    assert.equal(immediateOpen.status, 200);
    assert.match(immediateOpen.headers.get("content-type") ?? "", /image\/gif/);

    const [beforeGrace] = await db
      .select()
      .from(shared.broadcasts)
      .where(eq(shared.broadcasts.id, created.broadcast.id));
    assert.equal(beforeGrace.openCount, 0, "delivery-time prefetches must not count as opens");

    await db
      .update(shared.broadcastRecipients)
      .set({ sentAt: new Date(Date.now() - 120_000) })
      .where(eq(shared.broadcastRecipients.id, recipientLog.id));

    const openRes = await fetch(
      `${base}/api/public/broadcasts/open?t=${recipientLog.trackingToken}`,
    );
    assert.equal(openRes.status, 200);

    const target = "https://example.com/read";
    const { broadcastClickUrl } = await import("../lib/broadcast/tracking");
    const clickRes = await fetch(
      broadcastClickUrl(base, recipientLog.trackingToken, target),
      { redirect: "manual" },
    );
    assert.equal(clickRes.status, 302);
    assert.equal(clickRes.headers.get("location"), target);

    const [tracked] = await db
      .select()
      .from(shared.broadcasts)
      .where(eq(shared.broadcasts.id, created.broadcast.id));
    assert.equal(tracked.openCount, 1);
    assert.equal(tracked.clickCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    await db.delete(shared.projects).where(eq(shared.projects.id, project.id));
    await db.delete(shared.users).where(eq(shared.users.id, user.id));
    (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
});
