import type { Express, Request, Response } from "express";
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import pLimit from "p-limit";
import { randomBytes } from "node:crypto";
import { db } from "../db";
import { storage } from "../storage";
import {
  broadcastRecipients,
  broadcasts,
  waitlistSubscribers,
  waitlists,
  type Broadcast as BroadcastRow,
  type User,
} from "@shared/schema";
import {
  DEFAULT_BROADCAST_BODY,
  DEFAULT_BROADCAST_CTA_LABEL,
  broadcastAudienceSchema,
  broadcastDefaultCtaUrl,
  createBroadcastSchema,
  isBroadcastEditable,
  sendBroadcastSchema,
  updateBroadcastSchema,
  type Broadcast,
  type BroadcastAudience,
} from "@shared/broadcast";
import { communityRoleCanWrite } from "@shared/community";
import {
  DEFAULT_WAITLISTS_MAIL_DOMAIN,
  projectMailAddress,
} from "@shared/email-addresses";
import { workspaceSiteOrigin } from "@shared/public-urls";
import { apiRateLimiter, getPublicUrl, requireAuth } from "./helpers";
import { ensureBroadcastSchema } from "../lib/broadcast/schema";
import { ensureCommunitySchema } from "../lib/community/schema";
import {
  resolveBroadcastHtml,
  resolveBroadcastText,
  sanitizeBroadcastHtml,
  type BroadcastTokenValues,
} from "../lib/broadcast/html";
import { loadProjectMailContext, projectEmailLogo } from "../lib/project-mail";
import { canDeliverMail, sendWaitlistEmail } from "../email";
import { buildBroadcastEmail } from "../emails/broadcast";
import {
  instrumentBroadcastEmail,
  verifyBroadcastClickSignature,
  TRANSPARENT_GIF,
} from "../lib/broadcast/tracking";
import { stripHtml } from "../emailTemplates";

const SEND_CONCURRENCY = 4;
const SCHEDULE_GRACE_MS = 30_000;
const OPEN_TRACKING_GRACE_MS = 60_000;

type Recipient = {
  id: string;
  email: string;
  name: string | null;
  unsubscribeToken: string;
};

function currentUser(req: Request): User {
  return req.user as User;
}

async function ready(): Promise<void> {
  await ensureBroadcastSchema();
  await ensureCommunitySchema();
}

async function resolveProject(
  req: Request,
  res: Response,
  projectId: string | null | undefined,
  write = false,
): Promise<string | null> {
  const user = currentUser(req);
  const resolved = projectId || user.lastProjectId || "";
  if (!resolved) {
    res.status(400).json({ message: "No workspace selected" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, resolved);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (write && !communityRoleCanWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return resolved;
}

function normalizeStoredAudience(value: unknown): BroadcastAudience {
  const parsed = broadcastAudienceSchema.safeParse(value);
  if (!parsed.success) return { kind: "all" };
  const audience = parsed.data;
  if (audience.kind === "people") {
    return {
      kind: "people",
      people: audience.people.map((person) => ({
        id: person.id,
        name: person.name ?? null,
        email: person.email ?? "",
      })),
    };
  }
  return { kind: "all" };
}

function serialize(row: BroadcastRow): Broadcast {
  return {
    id: row.id,
    subject: row.subject,
    preheader: row.preheader,
    headline: row.headline,
    bodyHtml: row.bodyHtml,
    ctaLabel: row.ctaLabel,
    ctaUrl: row.ctaUrl,
    audience: normalizeStoredAudience(row.audience),
    status: row.status as Broadcast["status"],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    stats:
      row.status === "sent"
        ? {
            recipients: row.recipientCount,
            opens: row.openCount,
            clicks: row.clickCount,
          }
        : null,
  };
}

async function loadBroadcast(id: string): Promise<BroadcastRow | null> {
  const [row] = await db.select().from(broadcasts).where(eq(broadcasts.id, id)).limit(1);
  return row ?? null;
}

async function loadBroadcastForRequest(
  req: Request,
  res: Response,
  id: string,
  write = false,
): Promise<BroadcastRow | null> {
  const row = await loadBroadcast(id);
  if (!row) {
    res.status(404).json({ message: "Broadcast not found" });
    return null;
  }
  const projectId = await resolveProject(req, res, row.projectId, write);
  if (!projectId) return null;
  return row;
}

async function resolveAudienceSnapshot(
  projectId: string,
  input: unknown,
): Promise<BroadcastAudience> {
  const parsed = broadcastAudienceSchema.safeParse(input ?? { kind: "all" });
  if (!parsed.success) return { kind: "all" };
  const audience = parsed.data;

  if (audience.kind === "all") return { kind: "all" };

  const subscriberIds = [...new Set(audience.people.map((person) => person.id))];
  if (subscriberIds.length === 0) return { kind: "people", people: [] };
  const rows = await db
    .select({
      id: waitlistSubscribers.id,
      name: waitlistSubscribers.name,
      email: waitlistSubscribers.email,
    })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.projectId, projectId),
        eq(waitlistSubscribers.status, "confirmed"),
        inArray(waitlistSubscribers.id, subscriberIds),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    kind: "people",
    people: subscriberIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [{ id: row.id, name: row.name, email: row.email }] : [];
    }),
  };
}

async function resolveRecipients(row: BroadcastRow): Promise<Recipient[]> {
  const confirmed = await db
    .select({
      id: waitlistSubscribers.id,
      email: waitlistSubscribers.email,
      name: waitlistSubscribers.name,
      unsubscribeToken: waitlistSubscribers.unsubscribeToken,
      position: waitlistSubscribers.position,
    })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.projectId, row.projectId),
        eq(waitlistSubscribers.status, "confirmed"),
      ),
    )
    .orderBy(asc(waitlistSubscribers.position));

  const audience = normalizeStoredAudience(row.audience);
  let pool = confirmed;

  if (audience.kind === "people") {
    const ids = new Set(audience.people.map((person) => person.id));
    pool = confirmed.filter((subscriber) => ids.has(subscriber.id));
  }

  const seen = new Set<string>();
  return pool.filter((subscriber) => {
    const key = subscriber.email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function firstName(name: string | null): string {
  const trimmed = name?.trim();
  if (!trimmed) return "there";
  return trimmed.split(/\s+/)[0] ?? "there";
}

function broadcastBaseUrl(req?: Request): string {
  if (req) return getPublicUrl(req);
  return (process.env.PUBLIC_URL || "https://askrocko.com").replace(/\/+$/, "");
}

function tokenValues(
  recipient: Recipient,
  workspaceName: string,
): BroadcastTokenValues {
  return {
    firstName: firstName(recipient.name),
    email: recipient.email,
    workspaceName,
  };
}

function fromAddress(projectSlug: string): string | null {
  const domain =
    (process.env.WAITLISTS_MAIL_DOMAIN || "").trim() || DEFAULT_WAITLISTS_MAIL_DOMAIN;
  return projectMailAddress(projectSlug, domain);
}

async function processBroadcastInner(id: string, baseUrl: string): Promise<void> {
  await ready();
  const row = await loadBroadcast(id);
  if (!row || row.status !== "sending") return;

  const project = await loadProjectMailContext(row.projectId);
  if (!project) {
    await db
      .update(broadcasts)
      .set({
        status: "draft",
        lastError: "Workspace not found",
        updatedAt: new Date(),
      })
      .where(eq(broadcasts.id, id));
    return;
  }
  const fromEmail = fromAddress(project.slug);
  if (!fromEmail) {
    await db
      .update(broadcasts)
      .set({
        status: "draft",
        lastError: "Workspace has no sending address",
        updatedAt: new Date(),
      })
      .where(eq(broadcasts.id, id));
    return;
  }

  const recipients = await resolveRecipients(row);
  if (recipients.length === 0) {
    await db
      .update(broadcasts)
      .set({
        status: "draft",
        lastError: "No verified members match this audience",
        recipientCount: 0,
        updatedAt: new Date(),
      })
      .where(eq(broadcasts.id, id));
    return;
  }

  await db
    .insert(broadcastRecipients)
    .values(
      recipients.map((recipient) => ({
        broadcastId: id,
        subscriberId: recipient.id,
        email: recipient.email,
        name: recipient.name,
        status: "pending",
        trackingToken: randomBytes(18).toString("hex"),
      })),
    )
    .onConflictDoUpdate({
      target: [broadcastRecipients.broadcastId, broadcastRecipients.subscriberId],
      set: {
        email: sql`excluded.email`,
        name: sql`excluded.name`,
        status: "pending",
        error: null,
        sentAt: null,
        trackingToken: sql`coalesce(${broadcastRecipients.trackingToken}, excluded.tracking_token)`,
      },
    });

  const trackingRows = await db
    .select({
      subscriberId: broadcastRecipients.subscriberId,
      trackingToken: broadcastRecipients.trackingToken,
    })
    .from(broadcastRecipients)
    .where(eq(broadcastRecipients.broadcastId, id));
  const trackingTokens = new Map(
    trackingRows.map((entry) => [entry.subscriberId, entry.trackingToken]),
  );

  const logo = await projectEmailLogo(project, baseUrl);
  const sanitizedBody = sanitizeBroadcastHtml(row.bodyHtml);
  const brandHref = project.slug ? workspaceSiteOrigin(project.slug) : null;
  const limit = pLimit(SEND_CONCURRENCY);
  let sent = 0;
  let failed = 0;

  await Promise.all(
    recipients.map((recipient) =>
      limit(async () => {
        const values = tokenValues(recipient, project.name);
        const unsubscribeUrl = `${baseUrl}/unsubscribe?token=${encodeURIComponent(
          recipient.unsubscribeToken,
        )}`;
        const email = buildBroadcastEmail({
          brandName: project.name,
          logoUrl: logo.logoUrl,
          brandHref,
          subject: resolveBroadcastText(row.subject, values),
          headline: resolveBroadcastText(row.headline, values),
          bodyHtml: resolveBroadcastHtml(sanitizedBody, values),
          ctaLabel: resolveBroadcastText(row.ctaLabel, values),
          ctaUrl: resolveBroadcastText(row.ctaUrl, values),
          unsubscribeUrl,
          hideBranding: Boolean(project.hideBranding),
        });
        const trackingToken = trackingTokens.get(recipient.id);
        const html = trackingToken
          ? instrumentBroadcastEmail(email.html, baseUrl, trackingToken)
          : email.html;
        const oneClickUrl = `${baseUrl}/api/public/waitlists/unsubscribe/one-click?token=${encodeURIComponent(
          recipient.unsubscribeToken,
        )}`;
        const ok = await sendWaitlistEmail({
          to: recipient.email,
          ...email,
          html,
          from: { name: project.name, email: fromEmail },
          attachments: logo.attachments,
          headers: {
            "List-Unsubscribe": `<${oneClickUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }).catch((error) => {
          console.warn(`[broadcast] send failed for ${recipient.email}:`, error);
          return false;
        });

        await db
          .update(broadcastRecipients)
          .set({
            status: ok ? "sent" : "failed",
            sentAt: ok ? new Date() : null,
            error: ok ? null : "Delivery failed",
          })
          .where(
            and(
              eq(broadcastRecipients.broadcastId, id),
              eq(broadcastRecipients.subscriberId, recipient.id),
            ),
          );

        if (ok) sent += 1;
        else failed += 1;
      }),
    ),
  );

  const now = new Date();
  await db
    .update(broadcasts)
    .set({
      status: sent > 0 ? "sent" : "draft",
      sentAt: sent > 0 ? now : null,
      recipientCount: sent,
      lastError:
        failed > 0
          ? `${failed} of ${recipients.length} emails could not be delivered`
          : null,
      updatedAt: now,
    })
    .where(eq(broadcasts.id, id));
}

async function processBroadcast(id: string, baseUrl: string): Promise<void> {
  try {
    await processBroadcastInner(id, baseUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sending failed";
    const [counts] = await db
      .select({
        sent: sql<number>`count(*) filter (where ${broadcastRecipients.status} = 'sent')::int`,
      })
      .from(broadcastRecipients)
      .where(eq(broadcastRecipients.broadcastId, id));
    const sent = Number(counts?.sent ?? 0);
    await db
      .update(broadcasts)
      .set({
        status: sent > 0 ? "sent" : "draft",
        sentAt: sent > 0 ? new Date() : null,
        recipientCount: sent,
        lastError: message,
        updatedAt: new Date(),
      })
      .where(eq(broadcasts.id, id));
    throw error;
  }
}

async function recordBroadcastOpen(token: string): Promise<void> {
  const [row] = await db
    .select({
      id: broadcastRecipients.id,
      broadcastId: broadcastRecipients.broadcastId,
      openedAt: broadcastRecipients.openedAt,
      sentAt: broadcastRecipients.sentAt,
    })
    .from(broadcastRecipients)
    .where(eq(broadcastRecipients.trackingToken, token))
    .limit(1);
  if (!row || row.openedAt || !row.sentAt) return;
  if (Date.now() - row.sentAt.getTime() < OPEN_TRACKING_GRACE_MS) return;
  const [updated] = await db
    .update(broadcastRecipients)
    .set({ openedAt: new Date() })
    .where(and(eq(broadcastRecipients.id, row.id), isNull(broadcastRecipients.openedAt)))
    .returning({ id: broadcastRecipients.id });
  if (!updated) return;
  await db
    .update(broadcasts)
    .set({ openCount: sql`${broadcasts.openCount} + 1` })
    .where(eq(broadcasts.id, row.broadcastId));
}

async function recordBroadcastClick(token: string): Promise<boolean> {
  const [row] = await db
    .select({
      id: broadcastRecipients.id,
      broadcastId: broadcastRecipients.broadcastId,
      clickedAt: broadcastRecipients.clickedAt,
    })
    .from(broadcastRecipients)
    .where(eq(broadcastRecipients.trackingToken, token))
    .limit(1);
  if (!row) return false;
  if (!row.clickedAt) {
    const [updated] = await db
      .update(broadcastRecipients)
      .set({ clickedAt: new Date() })
      .where(and(eq(broadcastRecipients.id, row.id), isNull(broadcastRecipients.clickedAt)))
      .returning({ id: broadcastRecipients.id });
    if (updated) {
      await db
        .update(broadcasts)
        .set({ clickCount: sql`${broadcasts.clickCount} + 1` })
        .where(eq(broadcasts.id, row.broadcastId));
    }
  }
  return true;
}

function clickTarget(value: unknown): string | null {
  try {
    const url = new URL(String(value ?? ""));
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

async function processDueBroadcasts(): Promise<void> {
  await ready();
  const due = await db
    .select()
    .from(broadcasts)
    .where(
      and(
        eq(broadcasts.status, "scheduled"),
        isNotNull(broadcasts.scheduledFor),
        lte(broadcasts.scheduledFor, new Date()),
      ),
    )
    .limit(10);

  for (const row of due) {
    const [claimed] = await db
      .update(broadcasts)
      .set({ status: "sending", updatedAt: new Date() })
      .where(and(eq(broadcasts.id, row.id), eq(broadcasts.status, "scheduled")))
      .returning();
    if (claimed) {
      await processBroadcast(claimed.id, broadcastBaseUrl()).catch((error) => {
        console.error("[broadcast] scheduled send failed:", error);
      });
    }
  }
}

let schedulerStarted = false;

function startScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  setInterval(() => {
    void processDueBroadcasts().catch((error) => {
      console.error("[broadcast] scheduler failed:", error);
    });
  }, 60_000).unref();
}

export function registerBroadcastRoutes(app: Express): void {
  startScheduler();

  app.get("/api/public/broadcasts/open", async (req, res) => {
    const token = String(req.query.t ?? "");
    if (token) {
      await recordBroadcastOpen(token).catch((error) => {
        console.warn("[broadcast] open tracking failed:", error);
      });
    }
    res.setHeader("Content-Type", "image/gif");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    return res.status(200).send(TRANSPARENT_GIF);
  });

  app.get("/api/public/broadcasts/click", async (req, res) => {
    const rawTarget = String(req.query.url ?? "");
    const token = String(req.query.t ?? "");
    const signature = String(req.query.sig ?? "");
    if (!verifyBroadcastClickSignature(token, rawTarget, signature)) {
      return res.status(400).send("Invalid link");
    }
    const target = clickTarget(rawTarget);
    if (!target) return res.status(400).send("Invalid link");
    const tracked = await recordBroadcastClick(token).catch((error) => {
      console.warn("[broadcast] click tracking failed:", error);
      return false;
    });
    if (!tracked) return res.status(404).send("This link is no longer available.");
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(302, target);
  });

  app.get("/api/broadcasts", requireAuth, async (req, res) => {
    try {
      await ready();
      const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;
      const rows = await db
        .select()
        .from(broadcasts)
        .where(eq(broadcasts.projectId, projectId))
        .orderBy(asc(broadcasts.createdAt));
      return res.json({ broadcasts: rows.map(serialize) });
    } catch (error) {
      console.error("[broadcast] list failed:", error);
      return res.status(500).json({ message: "Failed to load broadcasts" });
    }
  });

  app.post("/api/broadcasts", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ready();
      const parsed = createBroadcastSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid broadcast" });
      }
      const projectId = await resolveProject(req, res, parsed.data.projectId, true);
      if (!projectId) return;
      const project = await loadProjectMailContext(projectId);
      const audience = await resolveAudienceSnapshot(
        projectId,
        parsed.data.audience ?? { kind: "all" },
      );
      const [row] = await db
        .insert(broadcasts)
        .values({
          projectId,
          createdBy: currentUser(req).id,
          subject: parsed.data.subject ?? "",
          preheader: parsed.data.preheader ?? "",
          headline: parsed.data.headline ?? "",
          bodyHtml: parsed.data.bodyHtml ?? DEFAULT_BROADCAST_BODY,
          ctaLabel: parsed.data.ctaLabel ?? DEFAULT_BROADCAST_CTA_LABEL,
          ctaUrl:
            parsed.data.ctaUrl ??
            broadcastDefaultCtaUrl(project?.slug),
          audience,
          status: "draft",
        })
        .returning();
      return res.status(201).json({ broadcast: serialize(row) });
    } catch (error) {
      console.error("[broadcast] create failed:", error);
      return res.status(500).json({ message: "Failed to create broadcast" });
    }
  });

  app.get("/api/broadcasts/:id", requireAuth, async (req, res) => {
    try {
      await ready();
      const row = await loadBroadcastForRequest(req, res, String(req.params.id));
      if (!row) return;
      return res.json({ broadcast: serialize(row) });
    } catch (error) {
      console.error("[broadcast] load failed:", error);
      return res.status(500).json({ message: "Failed to load broadcast" });
    }
  });

  app.patch("/api/broadcasts/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ready();
      const row = await loadBroadcastForRequest(req, res, String(req.params.id), true);
      if (!row) return;
      if (!isBroadcastEditable(row.status as Broadcast["status"])) {
        return res.status(409).json({ message: "This broadcast can no longer be edited" });
      }
      const parsed = updateBroadcastSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid broadcast" });
      }
      const data = parsed.data;
      const updates: Partial<typeof broadcasts.$inferInsert> = {
        updatedAt: new Date(),
        lastError: null,
      };
      if (data.subject !== undefined) updates.subject = data.subject;
      if (data.preheader !== undefined) updates.preheader = data.preheader;
      if (data.headline !== undefined) updates.headline = data.headline;
      if (data.bodyHtml !== undefined) updates.bodyHtml = data.bodyHtml;
      if (data.ctaLabel !== undefined) updates.ctaLabel = data.ctaLabel;
      if (data.ctaUrl !== undefined) updates.ctaUrl = data.ctaUrl;
      if (data.audience !== undefined) {
        updates.audience = await resolveAudienceSnapshot(row.projectId, data.audience);
      }
      const [updated] = await db
        .update(broadcasts)
        .set(updates)
        .where(eq(broadcasts.id, row.id))
        .returning();
      return res.json({ broadcast: serialize(updated) });
    } catch (error) {
      console.error("[broadcast] update failed:", error);
      return res.status(500).json({ message: "Failed to save broadcast" });
    }
  });

  app.delete("/api/broadcasts/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ready();
      const row = await loadBroadcastForRequest(req, res, String(req.params.id), true);
      if (!row) return;
      if (row.status === "sending") {
        return res.status(409).json({ message: "This broadcast is sending" });
      }
      await db.delete(broadcasts).where(eq(broadcasts.id, row.id));
      return res.json({ ok: true });
    } catch (error) {
      console.error("[broadcast] delete failed:", error);
      return res.status(500).json({ message: "Failed to delete broadcast" });
    }
  });

  app.post(
    "/api/broadcasts/:id/duplicate",
    requireAuth,
    apiRateLimiter,
    async (req, res) => {
      try {
        await ready();
        const row = await loadBroadcastForRequest(req, res, String(req.params.id), true);
        if (!row) return;
        const [copy] = await db
          .insert(broadcasts)
          .values({
            projectId: row.projectId,
            createdBy: currentUser(req).id,
            subject: row.subject ? `${row.subject} (copy)` : "",
            preheader: row.preheader,
            headline: row.headline,
            bodyHtml: row.bodyHtml,
            ctaLabel: row.ctaLabel,
            ctaUrl: row.ctaUrl,
            audience: normalizeStoredAudience(row.audience),
            status: "draft",
          })
          .returning();
        return res.status(201).json({ broadcast: serialize(copy) });
      } catch (error) {
        console.error("[broadcast] duplicate failed:", error);
        return res.status(500).json({ message: "Failed to duplicate broadcast" });
      }
    },
  );

  app.post(
    "/api/broadcasts/:id/send",
    requireAuth,
    apiRateLimiter,
    async (req, res) => {
      try {
        await ready();
        const row = await loadBroadcastForRequest(req, res, String(req.params.id), true);
        if (!row) return;
        if (row.status === "sending") {
          return res.status(409).json({ message: "This broadcast is already sending" });
        }
        if (row.status === "sent") {
          return res.status(409).json({ message: "This broadcast has already been sent" });
        }
        if (!isBroadcastEditable(row.status as Broadcast["status"])) {
          return res.status(409).json({ message: "This broadcast cannot be sent" });
        }
        const parsed = sendBroadcastSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          return res.status(400).json({ message: "Invalid send request" });
        }
        if (!row.subject.trim()) {
          return res.status(400).json({ message: "Add a subject before sending" });
        }
        if (!stripHtml(row.bodyHtml).trim()) {
          return res.status(400).json({ message: "Add a message before sending" });
        }
        const recipients = await resolveRecipients(row);
        if (recipients.length === 0) {
          return res.status(400).json({ message: "No verified members match this audience" });
        }
        if (!canDeliverMail()) {
          return res.status(503).json({ message: "Email delivery is not configured" });
        }

        const scheduledFor = parsed.data.scheduledFor
          ? new Date(parsed.data.scheduledFor)
          : null;
        if (
          scheduledFor &&
          !Number.isNaN(scheduledFor.getTime()) &&
          scheduledFor.getTime() > Date.now() + SCHEDULE_GRACE_MS
        ) {
          const [updated] = await db
            .update(broadcasts)
            .set({
              status: "scheduled",
              scheduledFor,
              sentAt: null,
              lastError: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(broadcasts.id, row.id),
                inArray(broadcasts.status, ["draft", "scheduled"]),
              ),
            )
            .returning();
          if (!updated) {
            return res.status(409).json({ message: "This broadcast is already sending" });
          }
          return res.json({ broadcast: serialize(updated) });
        }

        const [updated] = await db
          .update(broadcasts)
          .set({
            status: "sending",
            scheduledFor: null,
            sentAt: null,
            lastError: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(broadcasts.id, row.id),
              inArray(broadcasts.status, ["draft", "scheduled"]),
            ),
          )
          .returning();
        if (!updated) {
          return res.status(409).json({ message: "This broadcast is already sending" });
        }

        const baseUrl = broadcastBaseUrl(req);
        void processBroadcast(row.id, baseUrl).catch((error) => {
          console.error("[broadcast] send failed:", error);
        });
        return res.status(202).json({ broadcast: serialize(updated) });
      } catch (error) {
        console.error("[broadcast] send failed:", error);
        return res.status(500).json({ message: "Failed to send broadcast" });
      }
    },
  );
}
