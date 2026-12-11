import type { Express, Request, Response } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  communities,
  communityChangelogEntries,
  communityFeedbackItems,
  communityPostComments,
  communityPosts,
  communityRoadmapItems,
  COMMUNITY_FEEDBACK_KINDS,
  COMMUNITY_POST_STATUSES,
  ROADMAP_STAGES,
  subscriberAccounts,
  waitlistSubscribers,
  waitlists,
  type CommunityChangelogEntry,
  type CommunityFeedbackRow,
  type CommunityPost,
  type CommunityRoadmapItem,
  type User,
} from "@shared/schema";
import { apiRateLimiter, requireAuth } from "./helpers";
import { invalidatePublicCommunityForProject } from "./communities";
import { ensureCommunitySchema } from "../lib/community/schema";
import { ensureProjectCommunity } from "../lib/community/defaults";
import { backfillFeedbackItems } from "../lib/community/auto-feedback";
import { communityRoleCanWrite, normalizeCommunityConfig, normalizeCommunityHex } from "@shared/community";

function currentUser(req: Request): User {
  return req.user as User;
}

/** Drops the cached public board so schedule/publish changes show at once. */
function invalidatePublicBoard(projectId: string): void {
  void invalidatePublicCommunityForProject(projectId).catch(() => {});
}

async function resolveProjectId(
  req: Request,
  res: Response,
  projectId?: string | null,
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

async function loadCommunityForProject(projectId: string) {
  return ensureProjectCommunity(projectId);
}

function serializeChangelog(row: CommunityChangelogEntry) {
  return {
    id: row.id,
    date: row.date,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    tag: row.tag,
    title: row.title,
    body: row.body,
    points: Array.isArray(row.points) ? row.points : [],
    published: row.published,
  };
}

function serializeRoadmap(row: CommunityRoadmapItem) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    tag: row.tag,
    stage: row.stage,
    position: row.position,
  };
}

const changelogInputSchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date")
    .optional(),
  /** ISO timestamp; a future value hides the entry until then. */
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
  tag: z.string().trim().min(1, "Add a tag").max(24, "Tags are 24 characters or fewer").default("New"),
  title: z.string().trim().min(1, "Add a title").max(140),
  body: z.string().trim().max(4000).default(""),
  points: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  /** Draft by default; the owner has to publish or schedule explicitly. */
  published: z.boolean().default(false),
});

const roadmapInputSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(140),
  body: z.string().trim().max(2000).default(""),
  tag: z.string().trim().max(40).default("General"),
  stage: z.enum(ROADMAP_STAGES).default("planned"),
  position: z.number().int().min(0).max(100000).optional(),
});

const changelogTagSchema = z.object({
  tag: z.string().trim().min(1, "Add a tag name").max(24, "Tags are 24 characters or fewer"),
  /** Present when the tag is being renamed. */
  name: z.string().trim().min(1, "Add a tag name").max(24, "Tags are 24 characters or fewer").optional(),
  color: z.string().trim().max(9).optional(),
});

const changelogSettingsSchema = z.object({
  isPublic: z.boolean(),
});

const feedbackInputSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(140),
  body: z.string().trim().max(2000).default(""),
  authorName: z.string().trim().max(120).default(""),
  kind: z.enum(COMMUNITY_FEEDBACK_KINDS).default("feedback"),
  status: z.enum(COMMUNITY_POST_STATUSES).default("pending"),
  votes: z.number().int().min(0).max(1000000).optional(),
});

type FeedbackSourceMeta = {
  sourcePostTitle?: string | null;
  comments?: number;
  /** The source post author's picture — masked to null for anonymous posts. */
  authorAvatarUrl?: string | null;
  /** The waitlist subscriber behind the source post's author, when resolvable. */
  sourceSubscriberId?: string | null;
  /** The waitlist the source subscriber belongs to. */
  sourceWaitlistId?: string | null;
  /** The source post's live vote count, including the author's auto-upvote. */
  votes?: number | null;
};

function serializeFeedbackItem(row: CommunityFeedbackRow, source: FeedbackSourceMeta = {}) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    authorName: row.authorName,
    authorAvatarUrl: source.authorAvatarUrl ?? null,
    status: row.status,
    votes: source.votes ?? row.votes,
    origin: row.origin,
    sourcePostId: row.sourcePostId,
    sourcePostTitle: source.sourcePostTitle ?? null,
    sourceSubscriberId: source.sourceSubscriberId ?? null,
    sourceWaitlistId: source.sourceWaitlistId ?? null,
    comments: source.comments ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function saveChangelogTagColors(
  community: { id: string; config: unknown; name: string },
  colors: Record<string, string>,
): Promise<void> {
  const config = normalizeCommunityConfig(community.config, community.name);
  await db
    .update(communities)
    .set({ config: { ...config, changelogTagColors: colors }, updatedAt: new Date() })
    .where(eq(communities.id, community.id));
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function registerCommunityInsightRoutes(app: Express): void {
  /* ── Owner: load both boards ─────────────────────────────────────── */

  app.get("/api/communities/mine/insights", requireAuth, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.json({ changelog: [], roadmap: [], tagColors: {} });

      const [changelogRows, roadmapRows] = await Promise.all([
        db
          .select()
          .from(communityChangelogEntries)
          .where(eq(communityChangelogEntries.communityId, community.id))
          .orderBy(desc(communityChangelogEntries.date), desc(communityChangelogEntries.createdAt))
          .limit(200),
        db
          .select()
          .from(communityRoadmapItems)
          .where(eq(communityRoadmapItems.communityId, community.id))
          .orderBy(asc(communityRoadmapItems.position), asc(communityRoadmapItems.createdAt))
          .limit(200),
      ]);

      const config = normalizeCommunityConfig(community.config, community.name);
      return res.json({
        changelog: changelogRows.map(serializeChangelog),
        roadmap: roadmapRows.map(serializeRoadmap),
        tagColors: config.changelogTagColors,
      });
    } catch (err) {
      console.error("[community-insights] load failed:", err);
      return res.status(500).json({ message: "Failed to load changelog and roadmap" });
    }
  });

  /* ── Changelog ───────────────────────────────────────────────────── */

  app.post("/api/communities/mine/changelog", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = changelogInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const [row] = await db
        .insert(communityChangelogEntries)
        .values({
          communityId: community.id,
          createdBy: currentUser(req).id,
          date: parsed.data.date || today(),
          scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
          tag: parsed.data.tag,
          title: parsed.data.title,
          body: parsed.data.body,
          points: parsed.data.points,
          published: parsed.data.published,
        })
        .returning();
      invalidatePublicBoard(projectId);
      return res.status(201).json({ entry: serializeChangelog(row) });
    } catch (err) {
      console.error("[community-insights] changelog create failed:", err);
      return res.status(500).json({ message: "Failed to save the entry" });
    }
  });

  app.put("/api/communities/mine/changelog/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = changelogInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const [row] = await db
        .update(communityChangelogEntries)
        .set({
          date: parsed.data.date || today(),
          scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
          tag: parsed.data.tag,
          title: parsed.data.title,
          body: parsed.data.body,
          points: parsed.data.points,
          published: parsed.data.published,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(communityChangelogEntries.id, String(req.params.id)),
            eq(communityChangelogEntries.communityId, community.id),
          ),
        )
        .returning();
      if (!row) return res.status(404).json({ message: "Entry not found" });
      invalidatePublicBoard(projectId);
      return res.json({ entry: serializeChangelog(row) });
    } catch (err) {
      console.error("[community-insights] changelog update failed:", err);
      return res.status(500).json({ message: "Failed to save the entry" });
    }
  });

  app.delete("/api/communities/mine/changelog/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Community not found" });

      await db
        .delete(communityChangelogEntries)
        .where(
          and(
            eq(communityChangelogEntries.id, String(req.params.id)),
            eq(communityChangelogEntries.communityId, community.id),
          ),
        );
      invalidatePublicBoard(projectId);
      return res.json({ ok: true });
    } catch (err) {
      console.error("[community-insights] changelog delete failed:", err);
      return res.status(500).json({ message: "Failed to delete the entry" });
    }
  });

  /* ── Changelog tags (rename, recolour, delete) ───────────────────── */

  app.put("/api/communities/mine/changelog-tags", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = changelogTagSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const config = normalizeCommunityConfig(community.config, community.name);
      const colors: Record<string, string> = { ...config.changelogTagColors };
      const oldTag = parsed.data.tag;
      const nextName = parsed.data.name && parsed.data.name !== oldTag ? parsed.data.name : null;
      const hex = normalizeCommunityHex(parsed.data.color);

      if (nextName) {
        const previousColor = colors[oldTag];
        delete colors[oldTag];
        if (hex) colors[nextName] = hex;
        else if (previousColor) colors[nextName] = previousColor;
        await db
          .update(communityChangelogEntries)
          .set({ tag: nextName, updatedAt: new Date() })
          .where(
            and(
              eq(communityChangelogEntries.communityId, community.id),
              eq(communityChangelogEntries.tag, oldTag),
            ),
          );
      } else if (hex) {
        colors[oldTag] = hex;
      }

      await saveChangelogTagColors(community, colors);
      invalidatePublicBoard(projectId);
      return res.json({ tagColors: colors });
    } catch (err) {
      console.error("[community-insights] changelog tag save failed:", err);
      return res.status(500).json({ message: "Failed to save the tag" });
    }
  });

  app.delete("/api/communities/mine/changelog-tags/:tag", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Community not found" });

      const tag = String(req.params.tag).trim().slice(0, 24);
      if (!tag) return res.status(400).json({ message: "Missing tag" });

      const config = normalizeCommunityConfig(community.config, community.name);
      const colors: Record<string, string> = { ...config.changelogTagColors };
      delete colors[tag];

      // Entries keep the built-in default rather than pointing at a gone tag.
      await db
        .update(communityChangelogEntries)
        .set({ tag: "New", updatedAt: new Date() })
        .where(
          and(
            eq(communityChangelogEntries.communityId, community.id),
            eq(communityChangelogEntries.tag, tag),
          ),
        );
      await saveChangelogTagColors(community, colors);
      invalidatePublicBoard(projectId);
      return res.json({ ok: true, tagColors: colors });
    } catch (err) {
      console.error("[community-insights] changelog tag delete failed:", err);
      return res.status(500).json({ message: "Failed to delete the tag" });
    }
  });

  /* ── Changelog settings (public visibility) ──────────────────────── */

  app.put("/api/communities/mine/changelog-settings", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = changelogSettingsSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const config = normalizeCommunityConfig(community.config, community.name);
      await db
        .update(communities)
        .set({
          config: {
            ...config,
            sections: { ...config.sections, changelog: parsed.data.isPublic },
          },
          updatedAt: new Date(),
        })
        .where(eq(communities.id, community.id));
      invalidatePublicBoard(projectId);
      return res.json({ isPublic: parsed.data.isPublic });
    } catch (err) {
      console.error("[community-insights] changelog settings save failed:", err);
      return res.status(500).json({ message: "Failed to save the changelog settings" });
    }
  });

  /* ── Roadmap ─────────────────────────────────────────────────────── */

  app.post("/api/communities/mine/roadmap", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = roadmapInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      let position = parsed.data.position;
      if (position === undefined) {
        const [row] = await db
          .select({ next: sql<number>`coalesce(max(${communityRoadmapItems.position}), -1) + 1` })
          .from(communityRoadmapItems)
          .where(
            and(
              eq(communityRoadmapItems.communityId, community.id),
              eq(communityRoadmapItems.stage, parsed.data.stage),
            ),
          );
        position = Number(row?.next ?? 0);
      }

      const [created] = await db
        .insert(communityRoadmapItems)
        .values({
          communityId: community.id,
          createdBy: currentUser(req).id,
          title: parsed.data.title,
          body: parsed.data.body,
          tag: parsed.data.tag,
          stage: parsed.data.stage,
          position,
        })
        .returning();
      invalidatePublicBoard(projectId);
      return res.status(201).json({ item: serializeRoadmap(created) });
    } catch (err) {
      console.error("[community-insights] roadmap create failed:", err);
      return res.status(500).json({ message: "Failed to save the item" });
    }
  });

  app.put("/api/communities/mine/roadmap/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = roadmapInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const [existing] = await db
        .select({ stage: communityRoadmapItems.stage })
        .from(communityRoadmapItems)
        .where(
          and(
            eq(communityRoadmapItems.id, String(req.params.id)),
            eq(communityRoadmapItems.communityId, community.id),
          ),
        );
      if (!existing) return res.status(404).json({ message: "Item not found" });

      // A stage change appends the item to the end of its new column, which is
      // where the board already placed it optimistically; an edit in place
      // keeps the existing sort order.
      let nextPosition = parsed.data.position;
      if (nextPosition === undefined && parsed.data.stage !== existing.stage) {
        const [row] = await db
          .select({ next: sql<number>`coalesce(max(${communityRoadmapItems.position}), -1) + 1` })
          .from(communityRoadmapItems)
          .where(
            and(
              eq(communityRoadmapItems.communityId, community.id),
              eq(communityRoadmapItems.stage, parsed.data.stage),
            ),
          );
        nextPosition = Number(row?.next ?? 0);
      }

      const [row] = await db
        .update(communityRoadmapItems)
        .set({
          title: parsed.data.title,
          body: parsed.data.body,
          tag: parsed.data.tag,
          stage: parsed.data.stage,
          ...(nextPosition !== undefined ? { position: nextPosition } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(communityRoadmapItems.id, String(req.params.id)),
            eq(communityRoadmapItems.communityId, community.id),
          ),
        )
        .returning();
      if (!row) return res.status(404).json({ message: "Item not found" });
      invalidatePublicBoard(projectId);
      return res.json({ item: serializeRoadmap(row) });
    } catch (err) {
      console.error("[community-insights] roadmap update failed:", err);
      return res.status(500).json({ message: "Failed to save the item" });
    }
  });

  app.delete("/api/communities/mine/roadmap/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Community not found" });

      await db
        .delete(communityRoadmapItems)
        .where(
          and(
            eq(communityRoadmapItems.id, String(req.params.id)),
            eq(communityRoadmapItems.communityId, community.id),
          ),
        );
      invalidatePublicBoard(projectId);
      return res.json({ ok: true });
    } catch (err) {
      console.error("[community-insights] roadmap delete failed:", err);
      return res.status(500).json({ message: "Failed to delete the item" });
    }
  });

  /* ── Feedback board (classified items + owner additions) ─────────── */

  app.get("/api/communities/mine/feedback", requireAuth, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.json({ items: [] });

      // Older posts may predate the classifier or carry a generic tag; make
      // sure every clearly bug/feature post has its triage item.
      await backfillFeedbackItems(community.id);

      const rows = await db
        .select({
          item: communityFeedbackItems,
          sourceTitle: communityPosts.title,
          sourceAvatarUrl: communityPosts.authorAvatarUrl,
          sourceAnonymous: communityPosts.anonymous,
          sourceSubscriberAccountId: communityPosts.subscriberId,
          sourceVotes: communityPosts.votes,
          comments: sql<number>`(
            select count(*) from ${communityPostComments}
            where ${communityPostComments.postId} = ${communityFeedbackItems.sourcePostId}
          )::int`,
        })
        .from(communityFeedbackItems)
        .leftJoin(communityPosts, eq(communityPosts.id, communityFeedbackItems.sourcePostId))
        .where(eq(communityFeedbackItems.communityId, community.id))
        .orderBy(desc(communityFeedbackItems.createdAt))
        .limit(300);

      // Resolve source post authors to the waitlist subscriber row they came in
      // through, so the owner can open the subscriber's details from the board.
      const accountIds = [
        ...new Set(
          rows
            .filter((row) => !row.sourceAnonymous && row.sourceSubscriberAccountId)
            .map((row) => row.sourceSubscriberAccountId as string),
        ),
      ];
      const subscriberByAccount = new Map<string, { subscriberId: string; waitlistId: string }>();
      if (accountIds.length > 0) {
        const accounts = await db
          .select({ id: subscriberAccounts.id, email: subscriberAccounts.email })
          .from(subscriberAccounts)
          .where(inArray(subscriberAccounts.id, accountIds));
        const emails = accounts.map((account) => account.email);
        if (emails.length > 0) {
          const subscribers = await db
            .select({
              id: waitlistSubscribers.id,
              waitlistId: waitlistSubscribers.waitlistId,
              email: waitlistSubscribers.email,
            })
            .from(waitlistSubscribers)
            .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
            .where(
              and(
                eq(waitlists.communityId, community.id),
                inArray(waitlistSubscribers.email, emails),
              ),
            );
          const byEmail = new Map(subscribers.map((subscriber) => [subscriber.email, subscriber]));
          for (const account of accounts) {
            const subscriber = byEmail.get(account.email);
            if (subscriber) {
              subscriberByAccount.set(account.id, {
                subscriberId: subscriber.id,
                waitlistId: subscriber.waitlistId,
              });
            }
          }
        }
      }

      return res.json({
        items: rows.map((row) => {
          const subscriber = row.sourceAnonymous
            ? undefined
            : subscriberByAccount.get(row.sourceSubscriberAccountId ?? "");
          return serializeFeedbackItem(row.item, {
            sourcePostTitle: row.sourceTitle,
            comments: Number(row.comments ?? 0),
            authorAvatarUrl: row.sourceAnonymous ? null : row.sourceAvatarUrl,
            sourceSubscriberId: subscriber?.subscriberId ?? null,
            sourceWaitlistId: subscriber?.waitlistId ?? null,
            votes: row.sourceVotes,
          });
        }),
      });
    } catch (err) {
      console.error("[community-insights] feedback load failed:", err);
      return res.status(500).json({ message: "Failed to load feedback" });
    }
  });

  app.post("/api/communities/mine/feedback", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = feedbackInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const user = currentUser(req);
      const authorName =
        parsed.data.authorName || user.displayName || user.username || "You";

      const [created] = await db
        .insert(communityFeedbackItems)
        .values({
          communityId: community.id,
          kind: parsed.data.kind,
          title: parsed.data.title,
          body: parsed.data.body,
          authorName,
          status: parsed.data.status,
          votes: parsed.data.votes ?? 1,
          origin: "manual",
        })
        .returning();
      return res.status(201).json({ item: serializeFeedbackItem(created) });
    } catch (err) {
      console.error("[community-insights] feedback create failed:", err);
      return res.status(500).json({ message: "Failed to save the feedback" });
    }
  });

  app.put("/api/communities/mine/feedback/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const parsed = feedbackInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const [row] = await db
        .update(communityFeedbackItems)
        .set({
          title: parsed.data.title,
          body: parsed.data.body,
          kind: parsed.data.kind,
          ...(parsed.data.authorName ? { authorName: parsed.data.authorName } : {}),
          status: parsed.data.status,
          ...(parsed.data.votes !== undefined ? { votes: parsed.data.votes } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(communityFeedbackItems.id, String(req.params.id)),
            eq(communityFeedbackItems.communityId, community.id),
          ),
        )
        .returning();
      if (!row) return res.status(404).json({ message: "Feedback not found" });

      let sourcePostTitle: string | null = null;
      if (row.sourcePostId) {
        const [source] = await db
          .select({ title: communityPosts.title })
          .from(communityPosts)
          .where(eq(communityPosts.id, row.sourcePostId))
          .limit(1);
        sourcePostTitle = source?.title ?? null;
      }
      return res.json({ item: serializeFeedbackItem(row, { sourcePostTitle }) });
    } catch (err) {
      console.error("[community-insights] feedback update failed:", err);
      return res.status(500).json({ message: "Failed to save the feedback" });
    }
  });

  app.delete("/api/communities/mine/feedback/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined, true);
      if (!projectId) return;
      const community = await loadCommunityForProject(projectId);
      if (!community) return res.status(404).json({ message: "Community not found" });

      await db
        .delete(communityFeedbackItems)
        .where(
          and(
            eq(communityFeedbackItems.id, String(req.params.id)),
            eq(communityFeedbackItems.communityId, community.id),
          ),
        );
      return res.json({ ok: true });
    } catch (err) {
      console.error("[community-insights] feedback delete failed:", err);
      return res.status(500).json({ message: "Failed to delete the feedback" });
    }
  });
}
