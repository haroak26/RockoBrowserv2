import type { Express, Request, Response } from "express";
import path from "path";
import crypto from "node:crypto";
import multer from "multer";
import { and, asc, desc, eq, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  communities,
  communityChangelogEntries,
  communityPostComments,
  communityPostLikes,
  communityPosts,
  communityRoadmapItems,
  customDomains,
  projects,
  subscriberAccounts,
  waitlists,
  waitlistSubscribers,
  PLAN_LIMITS,
  type Community,
  type CommunityPost,
  type PlanTier,
  type User,
} from "@shared/schema";
import {
  communityAllowsWaitlistJoin,
  communityApprovesOnJoin,
  communityBoardAudience,
  communityRoleCanWrite,
  effectiveCommunityConfig,
  normalizeCommunityConfig,
  type CommunityBoardAudience,
  type CommunityConfig,
} from "@shared/community";
import {
  COMMUNITY_MAX_ATTACHMENTS,
  communityAttachmentSchema,
  createCommunityPostSchema,
  saveCommunityDraftSchema,
  type CommunityAttachment,
} from "@shared/community-posts";

import {
  apiRateLimiter,
  multerErrorMessage,
  planIncludesFeature,
  requireAuth,
  upload,
} from "./helpers";
import { ensureCommunitySchema } from "../lib/community/schema";
import { ensureProjectCommunity } from "../lib/community/defaults";
import { autoTagForKinds, inferFeedbackKinds } from "../lib/community/auto-feedback";
import {
  ANONYMOUS_AUTHOR_NAME,
  communityMemberIdentity,
  type CommunityMemberIdentity,
} from "../lib/community/identity";
import { resolveCommunityAccess } from "../lib/member/access";
import {
  getMemberMembership,
  hasApprovedCommunityMembership,
  memberCanViewCommunity,
  memberHasConfirmedWaitlistSignup,
} from "../lib/member/accounts";
import { isObjectStorageConfigured, uploadBlob } from "../blob-storage";
import { attachmentUpload, validateImageUpload } from "../lib/uploads";

function currentUser(req: Request): User {
  return req.user as User;
}

async function resolveProject(
  req: Request,
  res: Response,
  projectId?: string | null,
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
  return resolved;
}

/** Mutations require a writer role; viewers can still read the workspace. */
async function resolveProjectWriter(
  req: Request,
  res: Response,
  projectId?: string | null,
): Promise<string | null> {
  const resolved = await resolveProject(req, res, projectId);
  if (!resolved) return null;
  const access = await storage.canAccessProject(currentUser(req).id, resolved);
  if (!communityRoleCanWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return resolved;
}

const COMMUNITY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function planForProject(projectId: string): Promise<PlanTier> {
  const subscription = await storage.getSubscription(projectId);
  return ((subscription?.plan as PlanTier) ?? "free");
}

/**
 * Community slugs are globally unique, but they are auto-derived from the
 * workspace name — and many projects share a name. Instead of rejecting the
 * save, quietly suffix the slug until it is free (`cortardo-community`,
 * `cortardo-community-2`, …). A slug already owned by this workspace is kept.
 */
async function uniqueCommunitySlug(base: string, projectId: string): Promise<string> {
  const root = (base || "community").slice(0, 42).replace(/-+$/g, "") || "community";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? root : `${root}-${attempt + 1}`.slice(0, 48);
    const [owner] = await db
      .select({ projectId: communities.projectId })
      .from(communities)
      .where(eq(communities.slug, candidate))
      .limit(1);
    if (!owner || owner.projectId === projectId) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`.slice(0, 48);
}

function serializeCommunity(row: Community, config?: CommunityConfig) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    // A community row is always live; legacy status values must never make
    // the editor claim it is a draft.
    status: "published" as const,
    config: config ?? normalizeCommunityConfig(row.config, row.name),
    slugChanges: row.slugChanges ?? [],
    publishedAt: row.publishedAt ?? row.updatedAt,
    launchedAt: row.launchedAt ?? null,
    updatedAt: row.updatedAt,
  };
}

/**
 * The project's current logo. It is the source of truth for community
 * branding, so published pages and the sign-in panel follow a rebrand without
 * a manual re-save.
 */
async function resolveProjectLogo(projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ logoUrl: projects.logoUrl })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return row?.logoUrl ?? null;
}

/** Distinct approved members (by email) across every linked waitlist. */
async function communityMemberStats(communityId: string) {
  const [row] = await db
    .select({
      memberCount: sql<number>`count(distinct lower(${waitlistSubscribers.email})) filter (where ${waitlistSubscribers.communityStatus} = 'approved' and ${waitlistSubscribers.status} = 'confirmed')::int`,
      pendingCount: sql<number>`count(distinct lower(${waitlistSubscribers.email})) filter (where ${waitlistSubscribers.communityStatus} = 'pending' and ${waitlistSubscribers.status} = 'confirmed' and ${waitlistSubscribers.unsubscribedAt} is null)::int`,
    })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(eq(waitlists.communityId, communityId));
  // Direct signups have no waitlist row but are real members, so the public
  // member count has to include them.
  const [direct] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(subscriberAccounts)
    .where(
      and(
        eq(subscriberAccounts.communityId, communityId),
        eq(subscriberAccounts.directMember, true),
      ),
    );
  return {
    memberCount: Number(row?.memberCount ?? 0) + Number(direct?.count ?? 0),
    pendingCount: Number(row?.pendingCount ?? 0),
  };
}

/**
 * Confirmed referrals across every waitlist linked to this community, keyed
 * by the referrer's lower-cased email. A member can own a code on more than
 * one linked waitlist, so counts are merged per person rather than per row.
 */
async function communityReferralCounts(communityId: string): Promise<{
  byEmail: Map<string, number>;
  total: number;
}> {
  const result = await db.execute<{ email: string; referrals: number }>(sql`
    select
      lower(referrer.email) as email,
      count(*)::int as referrals
    from members referred
    join members referrer
      on referrer.referral_code = referred.referred_by
     and referrer.waitlist_id = referred.waitlist_id
    join waitlists w on w.id = referrer.waitlist_id
    where w.community_id = ${communityId}
      and referred.status = 'confirmed'
    group by lower(referrer.email)
  `);

  const byEmail = new Map<string, number>();
  let total = 0;
  for (const row of result.rows) {
    const email = String(row.email ?? "").trim().toLowerCase();
    const referrals = Number(row.referrals ?? 0);
    if (!email || referrals <= 0) continue;
    byEmail.set(email, referrals);
    total += referrals;
  }
  return { byEmail, total };
}

/** Public member wall: newest first, one row per email. */
async function communityPublicMembers(
  communityId: string,
  graduatedAt: Date | null,
  counts: Awaited<ReturnType<typeof communityReferralCounts>>,
  limit = 24,
) {
  const rows = await db
    .selectDistinctOn([sql`lower(${waitlistSubscribers.email})`], {
      name: waitlistSubscribers.name,
      email: waitlistSubscribers.email,
      joinedAt: waitlistSubscribers.communityJoinedAt,
      confirmedAt: waitlistSubscribers.confirmedAt,
      avatarUrl: subscriberAccounts.avatarUrl,
      accountId: subscriberAccounts.id,
    })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .leftJoin(
      subscriberAccounts,
      and(
        eq(subscriberAccounts.communityId, communityId),
        eq(sql`lower(${subscriberAccounts.email})`, sql`lower(${waitlistSubscribers.email})`),
      ),
    )
    .where(
      and(
        eq(waitlists.communityId, communityId),
        eq(waitlistSubscribers.communityStatus, "approved"),
        eq(waitlistSubscribers.status, "confirmed"),
      ),
    )
    .orderBy(sql`lower(${waitlistSubscribers.email})`, sql`${waitlistSubscribers.communityJoinedAt} desc nulls last`)
    .limit(limit);

  // Launched communities also take direct signups from the member auth page.
  // They have no waitlist row, so fold their accounts into the same wall.
  const directRows = await db
    .select({
      name: subscriberAccounts.name,
      email: subscriberAccounts.email,
      joinedAt: subscriberAccounts.createdAt,
      avatarUrl: subscriberAccounts.avatarUrl,
      accountId: subscriberAccounts.id,
    })
    .from(subscriberAccounts)
    .where(
      and(
        eq(subscriberAccounts.communityId, communityId),
        eq(subscriberAccounts.directMember, true),
      ),
    )
    .orderBy(desc(subscriberAccounts.createdAt))
    .limit(limit);

  const byEmail = new Map<
    string,
    {
      name: string | null;
      email: string;
      joinedAt: Date | null;
      confirmedAt: Date | null;
      avatarUrl: string | null;
      accountId: string | null;
    }
  >();
  for (const row of directRows) {
    const email = row.email.toLowerCase();
    byEmail.set(email, {
      name: row.name,
      email,
      joinedAt: row.joinedAt,
      confirmedAt: row.joinedAt,
      avatarUrl: row.avatarUrl,
      accountId: row.accountId,
    });
  }
  // A waitlist row is the richer source of truth when both exist.
  for (const row of rows) byEmail.set(row.email.toLowerCase(), row);

  return [...byEmail.values()]
    .sort((a, b) => (b.joinedAt?.getTime() ?? 0) - (a.joinedAt?.getTime() ?? 0))
    .slice(0, limit)
    .map((row) => ({
      id: row.accountId ?? null,
      name: row.name,
      // Never expose the full address on the public board; the client only
      // needs a stable source for initials.
      initialsSource: row.name?.trim() || row.email.split("@")[0] || "Member",
      joinedAt: row.joinedAt,
      avatarUrl: row.avatarUrl ?? null,
      referrals: counts.byEmail.get(row.email.toLowerCase()) ?? 0,
      /** Anyone who confirmed before the workspace first went live is a founding member. */
      founding:
        graduatedAt != null && row.confirmedAt != null && row.confirmedAt.getTime() <= graduatedAt.getTime(),
    }));
}

/**
 * A feed post as the public board renders it. A post written with the identity
 * picker set to "Anonymous" must never leak its author here — the `anonymous`
 * flag tells the renderer to draw the placeholder, and `authorName` is masked
 * as a second line of defence so a new read path cannot leak it by accident.
 */
function serializePublicPost(post: CommunityPost, comments = 0) {
  return {
    id: post.id,
    comments,
    title: post.title,
    body: post.body,
    tag: post.tag,
    authorName: post.anonymous ? ANONYMOUS_AUTHOR_NAME : post.authorName,
    authorAvatarUrl: post.anonymous ? null : post.authorAvatarUrl,
    /** Public account key so the feed can open the author's member profile. */
    authorId: post.anonymous ? null : post.subscriberId ?? post.createdBy ?? null,
    anonymous: post.anonymous,
    pinned: post.pinned,
    attachments: normalizePostAttachments(post.attachments),
    votes: post.votes,
    scheduledAt: post.scheduledAt ? post.scheduledAt.toISOString() : null,
    createdAt: post.createdAt.toISOString(),
  };
}

/**
 * Rows written before the attachments column existed, or by a client that sent
 * something unexpected, come back as null or malformed JSON. Validate each
 * entry so the renderer never sees a partial attachment object.
 */
function normalizePostAttachments(value: unknown): CommunityAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const parsed = communityAttachmentSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  }).slice(0, COMMUNITY_MAX_ATTACHMENTS);
}

/** Loads a community by slug. Every existing row is live. */
async function loadPublishedCommunity(
  slug: string,
): Promise<{
  row: Community;
  config: ReturnType<typeof normalizeCommunityConfig>;
  stage: string;
  audience: CommunityBoardAudience;
} | null> {
  const [loaded] = await db
    .select({ community: communities, stage: projects.stage })
    .from(communities)
    .innerJoin(projects, eq(projects.id, communities.projectId))
    .where(eq(communities.slug, slug))
    .limit(1);
  if (!loaded) return null;
  const row = loaded.community;
  const stored = normalizeCommunityConfig(row.config, row.name);
  return {
    row,
    config: effectiveCommunityConfig(stored, row.launchedAt),
    stage: loaded.stage === "live" ? "live" : "collect",
    audience: communityBoardAudience(stored, row.launchedAt, loaded.stage),
  };
}

/** Short-lived cache for public community payloads (private boards excluded). */
const PUBLIC_COMMUNITY_TTL_MS = 30_000;
const publicCommunityCache = new Map<string, { at: number; body: unknown }>();
const publicCommunityInflight = new Map<string, Promise<unknown>>();

async function cachedPublicCommunityBody(
  slug: string,
  row: Community,
  config: ReturnType<typeof normalizeCommunityConfig>,
): Promise<unknown> {
  const key = slug.toLowerCase();
  const cached = publicCommunityCache.get(key);
  if (cached && Date.now() - cached.at < PUBLIC_COMMUNITY_TTL_MS) {
    return cached.body;
  }
  let pending = publicCommunityInflight.get(key);
  if (!pending) {
    pending = buildPublicCommunityBody(row, config)
      .then((body) => {
        publicCommunityCache.set(key, { at: Date.now(), body });
        return body;
      })
      .finally(() => publicCommunityInflight.delete(key));
    publicCommunityInflight.set(key, pending);
  }
  return pending;
}

function invalidatePublicCommunity(slug: string | null | undefined): void {
  if (!slug) {
    publicCommunityCache.clear();
    return;
  }
  publicCommunityCache.delete(slug.toLowerCase());
}

/** Drops the cached public payload for a workspace's community (if it has one). */
export async function invalidatePublicCommunityForProject(projectId: string): Promise<void> {
  const [row] = await db
    .select({ slug: communities.slug })
    .from(communities)
    .where(eq(communities.projectId, projectId))
    .limit(1);
  invalidatePublicCommunity(row?.slug);
}

/** True when the team, an approved member, or a confirmed waitlist subscriber may read. */
async function canReadWaitlistScopedBoard(
  req: Request,
  communityId: string,
  projectId: string,
): Promise<boolean> {
  if (req.user) {
    const access = await storage.canAccessProject(req.user.id, projectId);
    if (access.allowed) return true;
  }
  if (!req.subscriber) return false;
  const member = await resolveCommunityAccess(req, communityId);
  if (member.canView) return true;
  return memberHasConfirmedWaitlistSignup(req.subscriber, communityId);
}

/** Caches only fully public boards; everything else stays private/noindex. */
function setCommunityReadHeaders(res: Response, audience: CommunityBoardAudience): void {
  if (audience === "public") {
    res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=120");
    res.set("X-Rocko-Cache", "public");
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
}

/** Heavy part of the public payload: stats, member wall, insights, posts. */
async function buildPublicCommunityBody(
  row: Community,
  config: ReturnType<typeof normalizeCommunityConfig>,
) {
  const [projectLogo, [projectRow], referralCounts] = await Promise.all([
    resolveProjectLogo(row.projectId),
    db
      .select({
        slug: projects.slug,
        stage: projects.stage,
        graduatedAt: projects.graduatedAt,
        hideBranding: projects.hideBranding,
      })
      .from(projects)
      .where(eq(projects.id, row.projectId))
      .limit(1),
    communityReferralCounts(row.id),
  ]);
  const resolvedConfig: CommunityConfig = projectLogo ? { ...config, logoUrl: projectLogo } : config;
  const [stats, members, changelogRows, roadmapRows, postRows, plan] = await Promise.all([
    communityMemberStats(row.id),
    communityPublicMembers(row.id, projectRow?.graduatedAt ?? null, referralCounts),
    db
      .select()
      .from(communityChangelogEntries)
      .where(
        and(
          eq(communityChangelogEntries.communityId, row.id),
          eq(communityChangelogEntries.published, true),
          // Scheduled entries stay hidden until their moment passes.
          or(
            isNull(communityChangelogEntries.scheduledAt),
            lte(communityChangelogEntries.scheduledAt, new Date()),
          ),
        ),
      )
      .orderBy(desc(communityChangelogEntries.date), desc(communityChangelogEntries.createdAt))
      .limit(50),
    db
      .select()
      .from(communityRoadmapItems)
      .where(eq(communityRoadmapItems.communityId, row.id))
      .orderBy(asc(communityRoadmapItems.position), asc(communityRoadmapItems.createdAt))
      .limit(100),
    db
      .select()
      .from(communityPosts)
      .where(
        and(
          eq(communityPosts.communityId, row.id),
          // Scheduled posts stay hidden until their moment passes.
          or(
            isNull(communityPosts.scheduledAt),
            lte(communityPosts.scheduledAt, new Date()),
          ),
        ),
      )
      .orderBy(desc(communityPosts.createdAt))
      .limit(100),
    planForProject(row.projectId),
  ]);
  const postIds = postRows.map((post) => post.id);
  const postCommentCounts = postIds.length
    ? await db
        .select({
          postId: communityPostComments.postId,
          count: sql<number>`count(*)::int`,
        })
        .from(communityPostComments)
        .where(inArray(communityPostComments.postId, postIds))
        .groupBy(communityPostComments.postId)
    : [];
  const commentCountByPost = new Map(
    postCommentCounts.map((entry) => [entry.postId, Number(entry.count ?? 0)]),
  );

  return {
    community: serializeCommunity(row, resolvedConfig),
    workspaceSlug: projectRow?.slug ?? "",
    /** Project lifecycle: the board changes its framing once live. */
    stage: projectRow?.stage === "live" ? "live" : "collect",
    /** Who can read the board right now (Collect public is waitlist-only). */
    audience: communityBoardAudience(config, row.launchedAt, projectRow?.stage),
    graduatedAt: projectRow?.graduatedAt ? projectRow.graduatedAt.toISOString() : null,
    /** Paid plans remove the Rocko badge from the board. */
    hideBranding:
      Boolean(projectRow?.hideBranding) &&
      Boolean(PLAN_LIMITS[plan]?.hideBranding ?? false),
    stats: { ...stats, referrals: referralCounts.total },
    members,
    changelogTagColors: config.sections.changelog ? config.changelogTagColors : {},
    changelog: config.sections.changelog
      ? changelogRows.map((entry) => ({
          id: entry.id,
          date: entry.date,
          scheduledAt: entry.scheduledAt ? entry.scheduledAt.toISOString() : null,
          tag: entry.tag,
          title: entry.title,
          body: entry.body,
          points: Array.isArray(entry.points) ? entry.points : [],
          published: entry.published,
        }))
      : [],
    roadmap: roadmapRows.map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      tag: item.tag,
      stage: item.stage,
      position: item.position,
    })),
    posts: postRows.map((post) =>
      serializePublicPost(post, commentCountByPost.get(post.id) ?? 0),
    ),
    // Announcements are retired; keep the field empty for older clients.
    announcements: [],
  };
}

/**
 * Public community payload shared with the custom-domain resolver. Returns
 * null for private boards — the auth-gated page route handles those.
 */
/**
 * A signed-in member account without an approved membership does not get the
 * board payload, even when the board itself is public. Their account can only
 * open the application tracker until the owner approves them.
 */
async function isPendingApplicant(
  req: Request,
  communityId: string,
  projectId: string,
): Promise<boolean> {
  if (!req.subscriber || req.subscriber.communityId !== communityId) return false;
  // A workspace owner/editor can share a browser with a pending member
  // account; their team access must never be shadowed by that session.
  if (req.user) {
    const projectAccess = await storage.canAccessProject(req.user.id, projectId);
    if (projectAccess.allowed) return false;
  }
  if (await memberCanViewCommunity(req.subscriber, communityId)) return false;
  const membership = await getMemberMembership(req.subscriber);
  return membership?.stage !== "member";
}

export async function getPublicCommunityPayload(
  workspaceSlug: string,
  slug: string,
): Promise<Record<string, unknown> | null> {
  await ensureCommunitySchema();
  const key = slug.toLowerCase();

  const [row] = await db
    .select({ community: communities, project: projects })
    .from(communities)
    .innerJoin(projects, eq(projects.id, communities.projectId))
    .where(
      and(
        eq(projects.slug, workspaceSlug.toLowerCase()),
        eq(communities.slug, key),
      ),
    );
  if (!row) return null;

  const stored = normalizeCommunityConfig(row.community.config, row.community.name);
  const config = effectiveCommunityConfig(stored, row.community.launchedAt);
  // Only a Live-stage public board is readable without a member session. A
  // Collect-stage public board is still scoped to that workspace's waitlist.
  if (communityBoardAudience(stored, row.community.launchedAt, row.project.stage) !== "public") {
    return null;
  }

  // Check audience before the cache so a public→private switch can never
  // serve a stale public payload from this process.
  const cached = publicCommunityCache.get(key);
  if (cached && Date.now() - cached.at < PUBLIC_COMMUNITY_TTL_MS) {
    return cached.body as Record<string, unknown>;
  }

  return (await cachedPublicCommunityBody(key, row.community, config)) as Record<string, unknown>;
}

export function registerCommunityRoutes(app: Express) {
  app.get("/api/communities/mine", requireAuth, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;
      // Communities are auto-created with their project. This also heals
      // projects created by older builds and legacy draft rows.
      const row = await ensureProjectCommunity(projectId, currentUser(req).id);
      const projectWaitlists = await db
        .select({
          id: waitlists.id,
          name: waitlists.name,
          slug: waitlists.slug,
          communityId: waitlists.communityId,
        })
        .from(waitlists)
        .where(eq(waitlists.projectId, projectId))
        .orderBy(waitlists.createdAt);

      const stats = row ? await communityMemberStats(row.id) : { memberCount: 0, pendingCount: 0 };
      return res.json({
        community: row ? serializeCommunity(row) : null,
        waitlists: projectWaitlists.map((waitlist) => ({
          id: waitlist.id,
          name: waitlist.name,
          slug: waitlist.slug,
          linked: Boolean(row && waitlist.communityId === row.id),
        })),
        stats,
      });
    } catch (err) {
      console.error("[communities] load draft failed:", err);
      return res.status(500).json({ message: "Failed to load community" });
    }
  });

  /** Links waitlists to the workspace community; unlisted ones are detached. */
  app.put("/api/communities/mine/waitlists", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const parsed = z
        .object({ waitlistIds: z.array(z.string().uuid()).max(200) })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });

      const projectId = await resolveProjectWriter(req, res, req.body?.projectId as string | undefined);
      if (!projectId) return;

      const [community] = await db
        .select()
        .from(communities)
        .where(eq(communities.projectId, projectId));
      if (!community) return res.status(404).json({ message: "Save your community first" });

      const projectWaitlists = await db
        .select({ id: waitlists.id, communityId: waitlists.communityId })
        .from(waitlists)
        .where(eq(waitlists.projectId, projectId));
      const owned = new Set(projectWaitlists.map((row) => row.id));
      const linkedIds = parsed.data.waitlistIds.filter((id) => owned.has(id));
      const unlinkedIds = [...owned].filter((id) => !linkedIds.includes(id));
      // Only newly attached waitlists get their existing confirmed subscribers
      // enrolled; re-saving the same links must never re-admit someone the
      // owner removed earlier.
      const newlyLinkedIds = projectWaitlists
        .filter((row) => linkedIds.includes(row.id) && row.communityId !== community.id)
        .map((row) => row.id);
      const config = effectiveCommunityConfig(
        normalizeCommunityConfig(community.config, community.name),
        community.launchedAt,
      );
      const autoApprove =
        communityAllowsWaitlistJoin(config) &&
        communityApprovesOnJoin(config.approval, community.launchedAt);

      await db.transaction(async (tx) => {
        if (unlinkedIds.length > 0) {
          await tx
            .update(waitlists)
            .set({ communityId: null, updatedAt: new Date() })
            .where(and(eq(waitlists.projectId, projectId), notInArray(waitlists.id, linkedIds)));
        }
        if (linkedIds.length > 0) {
          await tx
            .update(waitlists)
            .set({ communityId: community.id, updatedAt: new Date() })
            .where(and(eq(waitlists.projectId, projectId), inArray(waitlists.id, linkedIds)));
        }
        if (newlyLinkedIds.length > 0) {
          const now = new Date();
          await tx
            .update(waitlistSubscribers)
            .set(
              autoApprove
                ? {
                    communityStatus: "approved",
                    communityRejectionReason: null,
                    communityReviewedAt: now,
                    communityJoinedAt: sql`coalesce(${waitlistSubscribers.communityJoinedAt}, ${now})`,
                  }
                : { communityStatus: "pending" },
            )
            .where(
              and(
                inArray(waitlistSubscribers.waitlistId, newlyLinkedIds),
                eq(waitlistSubscribers.status, "confirmed"),
                eq(waitlistSubscribers.communityStatus, "none"),
              ),
            );
        }
      });

      const stats = await communityMemberStats(community.id);
      const updated = await db
        .select({
          id: waitlists.id,
          name: waitlists.name,
          slug: waitlists.slug,
          communityId: waitlists.communityId,
        })
        .from(waitlists)
        .where(eq(waitlists.projectId, projectId))
        .orderBy(waitlists.createdAt);

      return res.json({
        waitlists: updated.map((waitlist) => ({
          id: waitlist.id,
          name: waitlist.name,
          slug: waitlist.slug,
          linked: waitlist.communityId === community.id,
        })),
        stats,
      });
    } catch (err) {
      console.error("[communities] link waitlists failed:", err);
      return res.status(500).json({ message: "Failed to update waitlists" });
    }
  });

  app.put("/api/communities/mine", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const input = saveCommunityDraftSchema.parse({
        name: req.body?.name,
        slug: req.body?.slug,
        config: req.body?.config,
      });
      const projectId = await resolveProjectWriter(req, res, req.body?.projectId as string | undefined);
      if (!projectId) return;

      const name = input.name.slice(0, 60);
      const config = normalizeCommunityConfig(input.config, name);

      const [existing] = await db
        .select()
        .from(communities)
        .where(eq(communities.projectId, projectId))
        .limit(1);

      // Only the verified custom-domain flow may set this field; a draft save
      // must never be able to redirect the public page to another host.
      config.customDomain = existing
        ? normalizeCommunityConfig(existing.config, existing.name).customDomain
        : "";

      // Community URLs are permanent. New communities get a unique slug
      // derived from the workspace name; existing rows keep the slug they were
      // created with, even if an older client sends a different value.
      const slug = existing ? existing.slug : await uniqueCommunitySlug(input.slug, projectId);
      const slugChanges = existing?.slugChanges ?? [];

      // One community per workspace: insert-or-update in a single statement so
      // concurrent autosaves can never race into a duplicate row. Saving also
      // publishes: communities have no draft state, so owners never leave a
      // finished community invisible behind a manual publish step.
      const [inserted] = await db
        .insert(communities)
        .values({
          projectId,
          createdBy: currentUser(req).id,
          name,
          slug,
          config,
          slugChanges,
          status: "published",
          publishedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: communities.projectId,
          set: {
            name,
            slug,
            config,
            slugChanges,
            status: "published",
            publishedAt: sql`coalesce(${communities.publishedAt}, now())`,
            updatedAt: new Date(),
          },
        })
        .returning();
      let row = inserted;

      // A domain reserved before any page exists joins the community when
      // this is its first public page.
      if (!existing) {
        const [projectWaitlist] = await db
          .select({ id: waitlists.id })
          .from(waitlists)
          .where(eq(waitlists.projectId, projectId))
          .limit(1);
        if (!projectWaitlist) {
          const [orphanDomain] = await db
            .select()
            .from(customDomains)
            .where(
              and(
                eq(customDomains.projectId, projectId),
                isNull(customDomains.waitlistId),
                isNull(customDomains.communityId),
              ),
            )
            .orderBy(desc(customDomains.createdAt))
            .limit(1);
          if (orphanDomain) {
            await db
              .update(customDomains)
              .set({ communityId: row.id, updatedAt: new Date() })
              .where(eq(customDomains.id, orphanDomain.id));
            if (orphanDomain.status === "active") {
              const nextConfig = {
                ...normalizeCommunityConfig(row.config, row.name),
                customDomain: orphanDomain.hostname,
              };
              const [updated] = await db
                .update(communities)
                .set({ config: nextConfig, updatedAt: new Date() })
                .where(eq(communities.id, row.id))
                .returning();
              row = updated;
            }
          }
        }
      }

      invalidatePublicCommunity(row?.slug);
      return res.json({ community: serializeCommunity(row) });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      if ((err as { code?: string })?.code === "23505") {
        return res
          .status(409)
          .json({ code: "slug_taken", message: "That community URL is already taken" });
      }
      console.error("[communities] save draft failed:", err);
      return res.status(500).json({ message: "Failed to save community" });
    }
  });

  /** Live availability check for the community URL field. */
  app.get("/api/communities/slug-available", requireAuth, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.query.slug ?? "").trim();
      if (!slug || slug.length > 48 || !COMMUNITY_SLUG_PATTERN.test(slug)) {
        return res.json({ available: false, reason: "invalid" });
      }
      const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;
      const [owner] = await db
        .select({ projectId: communities.projectId })
        .from(communities)
        .where(eq(communities.slug, slug))
        .limit(1);
      const available = !owner || owner.projectId === projectId;
      return res.json({ available, reason: available ? null : "taken" });
    } catch (err) {
      console.error("[communities] slug check failed:", err);
      return res.status(500).json({ message: "Failed to check URL" });
    }
  });

  app.post(
    "/api/communities/mine/logo",
    requireAuth,
    apiRateLimiter,
    upload.single("logo"),
    async (req, res) => {
      try {
        await ensureCommunitySchema();
        if (!req.file) return res.status(400).json({ message: "Logo image is required" });
        const projectId = await resolveProjectWriter(req, res, req.body?.projectId as string | undefined);
        if (!projectId) return;
        const [community] = await db
          .select()
          .from(communities)
          .where(eq(communities.projectId, projectId));
        if (!community) return res.status(404).json({ message: "Save your community first" });
        const image = validateImageUpload(req.file);
        if (!image) {
          return res.status(400).json({ message: "Use a PNG, JPEG, WEBP, GIF or AVIF image" });
        }
        const filename = `community-logos/c-${community.id}-${Date.now()}${image.ext}`;
        const { url } = await uploadBlob({
          pathname: filename,
          body: req.file.buffer,
          contentType: image.contentType,
        });
        return res.json({ logoUrl: url });
      } catch (err) {
        console.error("[communities] logo upload failed:", err);
        return res.status(500).json({ message: "Failed to upload logo" });
      }
    },
  );

  app.post("/api/communities/mine/publish", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectWriter(req, res, req.body?.projectId as string | undefined);
      if (!projectId) return;

      const [existing] = await db.select().from(communities).where(eq(communities.projectId, projectId));
      if (!existing) return res.status(404).json({ message: "Save your community before publishing" });

      const [conflict] = await db
        .select({ id: communities.id })
        .from(communities)
        .where(and(eq(communities.slug, existing.slug), ne(communities.id, existing.id)));
      if (conflict) return res.status(409).json({ message: "That community URL is already taken" });

      const [updated] = await db
        .update(communities)
        .set({ status: "published", publishedAt: new Date(), updatedAt: new Date() })
        .where(eq(communities.id, existing.id))
        .returning();

      invalidatePublicCommunity(updated.slug);
      return res.json({ community: serializeCommunity(updated) });
    } catch (err) {
      console.error("[communities] publish failed:", err);
      return res.status(500).json({ message: "Failed to publish community" });
    }
  });

  app.delete("/api/communities/mine", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectWriter(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;
      await db.delete(communities).where(eq(communities.projectId, projectId));
      publicCommunityCache.clear();
      return res.json({ ok: true });
    } catch (err) {
      console.error("[communities] reset failed:", err);
      return res.status(500).json({ message: "Failed to reset community" });
    }
  });

  /**
   * Public branding for the community sign-in page. Only the safe, presentational
   * subset of the config — works for private boards too.
   */
  /** Workspace-scoped public community payload, the canonical page route. */
  app.get(
    "/api/public/workspaces/:workspaceSlug/communities/:slug",
    async (req, res) => {
      try {
        await ensureCommunitySchema();
        const workspaceSlug = String(req.params.workspaceSlug ?? "").toLowerCase();
        const slug = String(req.params.slug ?? "").toLowerCase();
        const [row] = await db
          .select({ community: communities, project: projects })
          .from(communities)
          .innerJoin(projects, eq(projects.id, communities.projectId))
          .where(
            and(
              eq(projects.slug, workspaceSlug),
              eq(communities.slug, slug),
            ),
          )
          .limit(1);
        if (!row) return res.status(404).json({ message: "Community not found" });

        const stored = normalizeCommunityConfig(row.community.config, row.community.name);
        const config = effectiveCommunityConfig(stored, row.community.launchedAt);
        const audience = communityBoardAudience(
          stored,
          row.community.launchedAt,
          row.project.stage,
        );

        // Pending applicants see their tracker, except on a Collect-stage
        // public board where the whole waitlist is the intended audience.
        if (audience !== "waitlist" && (await isPendingApplicant(req, row.community.id, row.community.projectId))) {
          return res.status(403).json({
            code: "membership-pending",
            message: "Your community access is under review.",
          });
        }

        if (audience === "private" || audience === "closed") {
          const userAllowed = req.user
            ? (await storage.canAccessProject(req.user.id, row.community.projectId)).allowed
            : false;
          const subscriberAllowed = req.subscriber
            ? (await resolveCommunityAccess(req, row.community.id)).canView
            : false;
          if (!userAllowed && !subscriberAllowed) {
            return res.status(403).json({
              code: "members-only",
              message: "This community is private. Sign in with your member account to continue.",
            });
          }
        } else if (audience === "waitlist") {
          if (!(await canReadWaitlistScopedBoard(req, row.community.id, row.community.projectId))) {
            return res.status(403).json({
              code: "members-only",
              message:
                "This community is open to waitlist subscribers. Sign in with the email you joined with to continue.",
            });
          }
        }

        const body = await buildPublicCommunityBody(row.community, config);
        setCommunityReadHeaders(res, audience);
        return res.json(body);
      } catch (err) {
        console.error("[communities] public load failed:", err);
        return res.status(500).json({ message: "Failed to load community" });
      }
    },
  );

  /** Workspace-scoped branding for the community sign-in page. */
  app.get(
    "/api/public/workspaces/:workspaceSlug/communities/:slug/branding",
    async (req, res) => {
      try {
        await ensureCommunitySchema();
        const workspaceSlug = String(req.params.workspaceSlug ?? "").toLowerCase();
        const slug = String(req.params.slug ?? "").toLowerCase();
        const [row] = await db
          .select({ community: communities, project: projects })
          .from(communities)
          .innerJoin(projects, eq(projects.id, communities.projectId))
          .where(
            and(
              eq(projects.slug, workspaceSlug),
              eq(communities.slug, slug),
            ),
          )
          .limit(1);
        if (!row) return res.status(404).json({ message: "Community not found" });
        const stored = normalizeCommunityConfig(row.community.config, row.community.name);
        const config = effectiveCommunityConfig(stored, row.community.launchedAt);
        const audience = communityBoardAudience(
          stored,
          row.community.launchedAt,
          row.project.stage,
        );
        config.logoUrl = (await resolveProjectLogo(row.community.projectId)) ?? config.logoUrl;
        return res.json({
          branding: {
            workspaceSlug: row.project.slug,
            slug: row.community.slug,
            name: row.project.name,
            tagline: row.project.tagline ?? "",
            about: row.project.description ?? "",
            logoUrl: config.logoUrl,
            accent: config.accent,
            theme: config.theme,
            visibility: config.visibility,
            audience,
            directSignupOpen: audience === "public",
            launchedAt: row.community.launchedAt ? row.community.launchedAt.toISOString() : null,
            hideBranding: Boolean(row.project.hideBranding),
          },
        });
      } catch (err) {
        console.error("[communities] branding load failed:", err);
        return res.status(500).json({ message: "Failed to load community" });
      }
    },
  );

  app.get("/api/communities/:slug/branding", async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.params.slug);
      const [row] = await db
        .select({
          community: communities,
          workspaceSlug: projects.slug,
          workspaceName: projects.name,
          workspaceTagline: projects.tagline,
          workspaceDescription: projects.description,
          workspaceStage: projects.stage,
          hideBranding: projects.hideBranding,
        })
        .from(communities)
        .innerJoin(projects, eq(projects.id, communities.projectId))
        .where(eq(communities.slug, slug));
      if (!row) return res.status(404).json({ message: "Community not found" });
      const stored = normalizeCommunityConfig(row.community.config, row.community.name);
      const config = effectiveCommunityConfig(stored, row.community.launchedAt);
      const audience = communityBoardAudience(
        stored,
        row.community.launchedAt,
        row.workspaceStage,
      );
      config.logoUrl = (await resolveProjectLogo(row.community.projectId)) ?? config.logoUrl;
      return res.json({
        branding: {
          workspaceSlug: row.workspaceSlug,
          slug: row.community.slug,
          name: row.workspaceName,
          tagline: row.workspaceTagline ?? "",
          about: row.workspaceDescription ?? "",
          logoUrl: config.logoUrl,
          accent: config.accent,
          theme: config.theme,
          visibility: config.visibility,
          audience,
          directSignupOpen: audience === "public",
          launchedAt: row.community.launchedAt ? row.community.launchedAt.toISOString() : null,
          hideBranding: Boolean(row.hideBranding),
        },
      });
    } catch (err) {
      console.error("[communities] branding load failed:", err);
      return res.status(500).json({ message: "Failed to load community" });
    }
  });

  /** Public read: every community row is live; private boards stay gated. */
  app.get("/api/communities/:slug", async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.params.slug).toLowerCase();

      const [loaded] = await db
        .select({ community: communities, stage: projects.stage })
        .from(communities)
        .innerJoin(projects, eq(projects.id, communities.projectId))
        .where(eq(communities.slug, slug))
        .limit(1);
      if (!loaded) return res.status(404).json({ message: "Community not found" });
      const row = loaded.community;

      const stored = normalizeCommunityConfig(row.config, row.name);
      const config = effectiveCommunityConfig(stored, row.launchedAt);
      const audience = communityBoardAudience(stored, row.launchedAt, loaded.stage);

      // Pending applicants see their tracker, except on a Collect-stage public
      // board where the whole waitlist is the intended audience.
      if (audience !== "waitlist" && (await isPendingApplicant(req, row.id, row.projectId))) {
        return res.status(403).json({
          code: "membership-pending",
          message: "Your community access is under review.",
        });
      }

      // The cache only ever holds fully public boards, so a stale entry can't
      // leak a private or waitlist-scoped board from this process.
      if (audience === "public") {
        const publicCached = publicCommunityCache.get(slug);
        if (publicCached && Date.now() - publicCached.at < PUBLIC_COMMUNITY_TTL_MS) {
          setCommunityReadHeaders(res, audience);
          return res.json(publicCached.body);
        }
      }
      if (audience === "private" || audience === "closed") {
        const userAllowed = req.user
          ? (await storage.canAccessProject(req.user.id, row.projectId)).allowed
          : false;
        // Only an approved member of this community (or the workspace team)
        // may open a private board.
        const subscriberAllowed = req.subscriber
          ? (await resolveCommunityAccess(req, row.id)).canView
          : false;
        if (!userAllowed && !subscriberAllowed) {
          return res.status(403).json({
            code: "members-only",
            message: "This community is private. Sign in with your member account to continue.",
          });
        }
      } else if (audience === "waitlist") {
        if (!(await canReadWaitlistScopedBoard(req, row.id, row.projectId))) {
          return res.status(403).json({
            code: "members-only",
            message:
              "This community is open to waitlist subscribers. Sign in with the email you joined with to continue.",
          });
        }
      }

      const body =
        audience === "public"
          ? await cachedPublicCommunityBody(slug, row, config)
          : await buildPublicCommunityBody(row, config);
      setCommunityReadHeaders(res, audience);
      return res.json(body);
    } catch (err) {
      console.error("[communities] public load failed:", err);
      return res.status(500).json({ message: "Failed to load community" });
    }
  });

  /**
   * Effective sign-in for the current browser session. A member account only
   * counts on its own community; a Rocko user counts as signed in on public
   * boards and, on private boards, when they have project access.
   */
  app.get("/api/communities/:slug/access", async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.params.slug).toLowerCase();
      const [row] = await db
        .select({
          id: communities.id,
          projectId: communities.projectId,
          config: communities.config,
          launchedAt: communities.launchedAt,
          stage: projects.stage,
        })
        .from(communities)
        .innerJoin(projects, eq(projects.id, communities.projectId))
        .where(eq(communities.slug, slug))
        .limit(1);
      if (!row) return res.status(404).json({ message: "Community not found" });

      const stored = normalizeCommunityConfig(row.config, slug);
      const config = effectiveCommunityConfig(stored, row.launchedAt);
      const audience = communityBoardAudience(stored, row.launchedAt, row.stage);
      const projectAccess = req.user
        ? await storage.canAccessProject(req.user.id, row.projectId)
        : { allowed: false, role: null };
      const subscriberAccess = await resolveCommunityAccess(req, row.id);
      const waitlistSubscriber = req.subscriber
        ? await memberHasConfirmedWaitlistSignup(req.subscriber, row.id)
        : false;
      const openBoard = audience === "public";
      const userSignedIn = Boolean(req.user) && (openBoard || projectAccess.allowed);

      return res.json({
        signedIn: userSignedIn || subscriberAccess.signedIn,
        member: projectAccess.allowed || subscriberAccess.member,
        canView:
          projectAccess.allowed ||
          subscriberAccess.canView ||
          (audience === "waitlist" && waitlistSubscriber),
        audience,
        // Team writers can publish before launch and when member posting is
        // off; the board names their entries updates until launch.
        canWrite: communityRoleCanWrite(projectAccess.role),
        role: projectAccess.role,
        communityId: row.id,
      });
    } catch (err) {
      console.error("[communities] access lookup failed:", err);
      return res.status(500).json({ message: "Failed to load board access" });
    }
  });

  /**
   * Guests get the 401 the board's own sign-in redirect expects. Registered
   * ahead of multer so an unauthenticated upload is refused before its bytes
   * are buffered. The identity is resolved against this board's id so a
   * member sign-in for another community cannot authorize a write here.
   */
  async function requireCommunityMember(req: Request, res: Response, next: () => void) {
    const slug = String(req.params.slug ?? "").toLowerCase();
    if (!slug) {
      return res.status(401).json({ code: "community-auth", message: "Sign in to continue" });
    }
    await ensureCommunitySchema();
    const [row] = await db
      .select({ id: communities.id })
      .from(communities)
      .where(eq(communities.slug, slug))
      .limit(1);
    if (!row) return res.status(404).json({ message: "Community not found" });
    if (!communityMemberIdentity(req, row.id)) {
      return res.status(401).json({ code: "community-auth", message: "Sign in to continue" });
    }
    next();
  }

  type CommunityWriteDenial = { status: number; message: string; code?: string };

  /**
   * The stream's write gate. Workspace owners, admins and editors can publish
   * before launch (where the feed calls entries updates) and when member
   * posting is off. Members need member posting to be on.
   */
  async function communityFeedWriteDenial(
    req: Request,
    row: Pick<Community, "id" | "projectId">,
    config: CommunityConfig,
    identity: CommunityMemberIdentity,
  ): Promise<CommunityWriteDenial | null> {
    if (req.user) {
      const user = req.user as User;
      const access = await storage.canAccessProject(user.id, row.projectId);
      if (access.allowed && communityRoleCanWrite(access.role)) return null;
    }

    if (!planIncludesFeature(await planForProject(row.projectId), "memberPosts")) {
      return {
        status: 403,
        message: "Member posts are available on Basic and above.",
      };
    }

    if (identity.kind === "subscriber") {
      const memberAccess = await resolveCommunityAccess(req, row.id);
      if (!memberAccess.canView) {
        return {
          status: 403,
          code: "membership-pending",
          message: "Your community access is still under review.",
        };
      }
    } else {
      const projectAccess = await storage.canAccessProject(identity.id, row.projectId);
      const approvedMember = await hasApprovedCommunityMembership(row.id, identity.email);
      if (!projectAccess.allowed && !approvedMember) {
        return {
          status: 403,
          code: "membership-pending",
          message: "Join this community before posting.",
        };
      }
      // A workspace viewer can read the board but not post through their
      // product identity unless they are also an approved community member.
      if (projectAccess.allowed && !communityRoleCanWrite(projectAccess.role) && !approvedMember) {
        return {
          status: 403,
          message: "You have view-only access to this workspace",
        };
      }
    }

    if (!config.membersCanPost) {
      return { status: 403, message: "This community is read-only" };
    }
    return null;
  }

  /** Uploads files for a feed post, returning durable `/api/objects/...` URLs. */
  app.post(
    "/api/communities/:slug/attachments",
    requireCommunityMember,
    apiRateLimiter,
    upload.array("files", COMMUNITY_MAX_ATTACHMENTS),
    async (req, res) => {
      try {
        await ensureCommunitySchema();
        const slug = String(req.params.slug).toLowerCase();
        const loaded = await loadPublishedCommunity(slug);
        if (!loaded) return res.status(404).json({ message: "Community not found" });
        const identity = communityMemberIdentity(req, loaded.row.id)!;
        // Only approved members and the workspace team may upload; a pending
        // account can sign in and read a public board but cannot write to it.
        const denied = await communityFeedWriteDenial(
          req,
          loaded.row,
          loaded.config,
          identity,
        );
        if (denied) {
          return res.status(denied.status).json({
            ...(denied.code ? { code: denied.code } : {}),
            message: denied.message,
          });
        }
        if (!planIncludesFeature(await planForProject(loaded.row.projectId), "attachments")) {
          return res.status(403).json({
            message: "File attachments are available on Basic and above.",
          });
        }
        // Uploads are the first half of a feed post, so a private board gates
        // them exactly like the post route does.
        if (loaded.config.visibility === "private") {
          const userAllowed = req.user
            ? (await storage.canAccessProject(req.user.id, loaded.row.projectId)).allowed
            : false;
          const subscriberAllowed = req.subscriber
            ? (await resolveCommunityAccess(req, loaded.row.id)).canView
            : false;
          if (!userAllowed && !subscriberAllowed) {
            return res.status(403).json({
              code: "members-only",
              message: "This community is private. Sign in with your member account to continue.",
            });
          }
        }

        const files = (req.files as Express.Multer.File[] | undefined) ?? [];
        if (files.length === 0) {
          return res.status(400).json({ message: "No files were uploaded" });
        }
        if (!isObjectStorageConfigured()) {
          return res
            .status(503)
            .json({ message: "File uploads are not configured on this server" });
        }

        // Scope keys to the community and owner so a URL can't be replayed onto
        // another community's post.
        const scope = identity.kind === "user" ? identity.id : "member";
        const uploaded: CommunityAttachment[] = [];
        for (const file of files) {
          const info = attachmentUpload(file);
          const basename = `${loaded.row.id}/${scope}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}${info.ext}`;
          const { url } = await uploadBlob({
            pathname: `community-attachments/${basename}`,
            body: file.buffer,
            contentType: info.contentType,
          });
          uploaded.push({
            name: file.originalname.slice(0, 200),
            url,
            kind: info.kind,
            size: file.size,
          });
        }
        return res.status(201).json({ attachments: uploaded });
      } catch (err) {
        if (err instanceof multer.MulterError) {
          return res.status(400).json({ message: multerErrorMessage(err) });
        }
        console.error("[communities] feed attachment upload failed:", err);
        return res.status(500).json({ message: "Failed to upload files" });
      }
    },
  );

  /** Member-authored post in the public community feed. */
  app.post("/api/communities/:slug/posts", requireCommunityMember, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.params.slug).toLowerCase();
      const loaded = await loadPublishedCommunity(slug);
      if (!loaded) return res.status(404).json({ message: "Community not found" });
      const { row, config } = loaded;
      const identity = communityMemberIdentity(req, row.id)!;

      // Approval is required to participate, not just to sign in. Pending and
      // rejected members keep read-only access to a public board. The
      // workspace team can still publish when member posting is off.
      const denied = await communityFeedWriteDenial(req, row, config, identity);
      if (denied) {
        return res.status(denied.status).json({
          ...(denied.code ? { code: denied.code } : {}),
          message: denied.message,
        });
      }
      // A private board's feed is still gated, exactly like its read path.
      if (config.visibility === "private") {
        const userAllowed = req.user
          ? (await storage.canAccessProject(req.user.id, row.projectId)).allowed
          : false;
        const subscriberAllowed = req.subscriber
          ? (await resolveCommunityAccess(req, row.id)).canView
          : false;
        if (!userAllowed && !subscriberAllowed) {
          return res.status(403).json({
            code: "members-only",
            message: "This community is private. Sign in with your member account to continue.",
          });
        }
      }

      const parsed = createCommunityPostSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });
      if (
        parsed.data.attachments.length > 0 &&
        !planIncludesFeature(await planForProject(row.projectId), "attachments")
      ) {
        return res.status(403).json({
          message: "File attachments are available on Basic and above.",
        });
      }

      // Tags are owner-defined: a member can only file under a tag the owner
      // still accepts, never one they closed off. Before launch, team writers
      // get one special tag for updates; after launch their entries are normal
      // posts and must use a configured tag like everyone else.
      const requestedTag = parsed.data.tag;
      const projectAccess =
        identity.kind === "user"
          ? await storage.canAccessProject(identity.id, row.projectId)
          : { allowed: false, role: null };
      const isTeamUpdate =
        !row.launchedAt &&
        Boolean(projectAccess.allowed) &&
        communityRoleCanWrite(projectAccess.role) &&
        requestedTag.toLowerCase() === "update";
      const requested =
        config.tags.find((entry) => entry.toLowerCase() === requestedTag.toLowerCase()) ?? "";
      if (!requested && !isTeamUpdate) {
        return res.status(400).json({ message: "That tag is not available" });
      }
      if (requested && config.disabledTags.includes(requested)) {
        return res.status(400).json({ message: "That tag is not available" });
      }
      // A generic "Feedback" tag on clearly buggy or feature-request copy is
      // corrected before insert, so the feed chip and the triage agree.
      const tag = isTeamUpdate
        ? "Update"
        : (autoTagForKinds(
            config.tags.filter((entry) => !config.disabledTags.includes(entry)),
            inferFeedbackKinds({
              tag: requested,
              title: parsed.data.title,
              body: parsed.data.body,
            }),
            requested,
          ) ?? requested);

      // Anonymous is only honoured when the owner enabled it — never let a
      // client opt out of attribution on a board that shows names.
      const anonymous = parsed.data.anonymous && config.anonymousPosting;
      // A future timestamp keeps the post out of every feed until it comes due;
      // reads filter on the column, so no separate scheduler is required.
      const scheduledAt = parsed.data.scheduledAt
        ? new Date(parsed.data.scheduledAt)
        : null;

      const [created] = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(communityPosts)
          .values({
            communityId: row.id,
            createdBy: identity.kind === "user" ? identity.id : null,
            subscriberId: identity.kind === "subscriber" ? identity.id : null,
            authorName: identity.name,
            authorAvatarUrl: identity.avatarUrl,
            anonymous,
            title: parsed.data.title,
            body: parsed.data.body,
            tag,
            attachments: parsed.data.attachments,
            votes: 1,
            scheduledAt,
          })
          .returning();
        const post = inserted[0];
        // `votes` mirrors the likes table, so the author's own upvote (including
        // on team updates) has to be a real row or the count drifts the moment
        // they unlike it.
        await tx.insert(communityPostLikes).values({
          postId: post.id,
          userId: identity.kind === "user" ? identity.id : null,
          subscriberId: identity.kind === "subscriber" ? identity.id : null,
        });
        return inserted;
      });

      // The feed is part of the cached public payload, so a new post would stay
      // invisible for up to the cache TTL without this.
      invalidatePublicCommunity(slug);
      // 2.0 writes feedback through feedback_items directly. The legacy
      // owner-only mirror is retired, so no classifier runs here.
      return res.status(201).json({ post: serializePublicPost(created) });
    } catch (err) {
      console.error("[communities] create feed post failed:", err);
      return res.status(500).json({ message: "Failed to publish post" });
    }
  });

  const commentBodySchema = z.object({
    body: z.string().trim().min(1).max(4000),
    parentId: z.string().uuid().nullable().optional(),
  });

  async function loadCommentablePost(
    req: Request,
    res: Response,
    slug: string,
    postId: string,
  ): Promise<{
    row: Community;
    config: ReturnType<typeof normalizeCommunityConfig>;
    post: typeof communityPosts.$inferSelect;
  } | null> {
    const loaded = await loadPublishedCommunity(slug);
    if (!loaded) {
      res.status(404).json({ message: "Community not found" });
      return null;
    }
    const [post] = await db
      .select()
      .from(communityPosts)
      .where(
        and(
          eq(communityPosts.id, postId),
          eq(communityPosts.communityId, loaded.row.id),
          or(
            isNull(communityPosts.scheduledAt),
            lte(communityPosts.scheduledAt, new Date()),
          ),
        ),
      )
      .limit(1);
    if (!post) {
      res.status(404).json({ message: "Post not found" });
      return null;
    }
    if (loaded.audience === "private" || loaded.audience === "closed") {
      const userAllowed = req.user
        ? (await storage.canAccessProject(req.user.id, loaded.row.projectId)).allowed
        : false;
      const subscriberAllowed = req.subscriber
        ? (await resolveCommunityAccess(req, loaded.row.id)).canView
        : false;
      if (!userAllowed && !subscriberAllowed) {
        res.status(403).json({
          code: "members-only",
          message: "This community is private. Sign in with your member account to continue.",
        });
        return null;
      }
    } else if (loaded.audience === "waitlist") {
      if (!(await canReadWaitlistScopedBoard(req, loaded.row.id, loaded.row.projectId))) {
        res.status(403).json({
          code: "members-only",
          message:
            "This community is open to waitlist subscribers. Sign in with the email you joined with to continue.",
        });
        return null;
      }
    }
    return { row: loaded.row, config: loaded.config, post };
  }

  function serializeComment(row: typeof communityPostComments.$inferSelect) {
    return {
      id: row.id,
      parentId: row.parentId,
      authorName: row.anonymous ? ANONYMOUS_AUTHOR_NAME : row.authorName,
      authorAvatarUrl: row.anonymous ? null : row.authorAvatarUrl,
      authorId: row.anonymous ? null : row.subscriberId ?? row.authorUserId ?? null,
      anonymous: row.anonymous,
      body: row.body,
      attachments: normalizePostAttachments(row.attachments),
      createdAt: row.createdAt.toISOString(),
    };
  }

  app.get(
    "/api/communities/:slug/posts/:postId/comments",
    async (req, res) => {
      try {
        const slug = String(req.params.slug ?? "").toLowerCase();
        const postId = String(req.params.postId ?? "");
        const loaded = await loadCommentablePost(req, res, slug, postId);
        if (!loaded) return;
        const rows = await db
          .select()
          .from(communityPostComments)
          .where(eq(communityPostComments.postId, loaded.post.id))
          .orderBy(asc(communityPostComments.createdAt));
        return res.json({ comments: rows.map(serializeComment) });
      } catch (err) {
        console.error("[communities] load comments failed:", err);
        return res.status(500).json({ message: "Failed to load comments" });
      }
    },
  );

  app.post(
    "/api/communities/:slug/posts/:postId/comments",
    requireCommunityMember,
    apiRateLimiter,
    async (req, res) => {
      try {
        const slug = String(req.params.slug ?? "").toLowerCase();
        const postId = String(req.params.postId ?? "");
        const loaded = await loadCommentablePost(req, res, slug, postId);
        if (!loaded) return;
        const identity = communityMemberIdentity(req, loaded.row.id)!;
        const denied = await communityFeedWriteDenial(
          req,
          loaded.row,
          loaded.config,
          identity,
        );
        if (denied) {
          return res.status(denied.status).json({
            ...(denied.code ? { code: denied.code } : {}),
            message: denied.message,
          });
        }
        const parsed = commentBodySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          return res.status(400).json({ message: "Write a comment first" });
        }
        if (parsed.data.parentId) {
          const [parent] = await db
            .select({ id: communityPostComments.id })
            .from(communityPostComments)
            .where(
              and(
                eq(communityPostComments.id, parsed.data.parentId),
                eq(communityPostComments.postId, loaded.post.id),
              ),
            )
            .limit(1);
          if (!parent) return res.status(404).json({ message: "Comment not found" });
        }
        const [created] = await db
          .insert(communityPostComments)
          .values({
            postId: loaded.post.id,
            parentId: parsed.data.parentId ?? null,
            authorUserId: identity.kind === "user" ? identity.id : null,
            subscriberId: identity.kind === "subscriber" ? identity.id : null,
            authorName: identity.name,
            authorAvatarUrl: identity.avatarUrl,
            anonymous: false,
            body: parsed.data.body,
            attachments: [],
          })
          .returning();
        invalidatePublicCommunity(slug);
        return res.status(201).json({ comment: serializeComment(created) });
      } catch (err) {
        console.error("[communities] create comment failed:", err);
        return res.status(500).json({ message: "Failed to save comment" });
      }
    },
  );

  /** Persist a signed-in member's upvote on a feed post. */
  async function setPostVote(
    req: Request,
    res: Response,
    slug: string,
    postId: string,
    voted: boolean,
  ) {
    await ensureCommunitySchema();
    const loaded = await loadPublishedCommunity(slug);
    if (!loaded) return res.status(404).json({ message: "Community not found" });
    const identity = communityMemberIdentity(req, loaded.row.id)!;
    const [post] = await db
      .select({ id: communityPosts.id })
      .from(communityPosts)
      .where(
        and(
          eq(communityPosts.id, postId),
          eq(communityPosts.communityId, loaded.row.id),
        ),
      )
      .limit(1);
    if (!post) return res.status(404).json({ message: "Post not found" });

    if (voted) {
      await db
        .insert(communityPostLikes)
        .values({
          postId: post.id,
          userId: identity.kind === "user" ? identity.id : null,
          subscriberId: identity.kind === "subscriber" ? identity.id : null,
        })
        .onConflictDoNothing();
    } else {
      await db
        .delete(communityPostLikes)
        .where(
          and(
            eq(communityPostLikes.postId, post.id),
            identity.kind === "user"
              ? eq(communityPostLikes.userId, identity.id)
              : eq(communityPostLikes.subscriberId, identity.id),
          ),
        );
    }

    const [count] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(communityPostLikes)
      .where(eq(communityPostLikes.postId, post.id));
    const [updated] = await db
      .update(communityPosts)
      .set({ votes: Number(count?.value ?? 0) })
      .where(eq(communityPosts.id, post.id))
      .returning({ votes: communityPosts.votes });
    invalidatePublicCommunity(slug);
    return res.json({ votes: updated?.votes ?? 0, voted });
  }

  app.post(
    "/api/communities/:slug/posts/:postId/vote",
    requireCommunityMember,
    apiRateLimiter,
    async (req, res) => {
      try {
        return await setPostVote(
          req,
          res,
          String(req.params.slug ?? "").toLowerCase(),
          String(req.params.postId ?? ""),
          true,
        );
      } catch (err) {
        console.error("[communities] vote failed:", err);
        return res.status(500).json({ message: "Failed to save your vote" });
      }
    },
  );

  app.delete(
    "/api/communities/:slug/posts/:postId/vote",
    requireCommunityMember,
    apiRateLimiter,
    async (req, res) => {
      try {
        return await setPostVote(
          req,
          res,
          String(req.params.slug ?? "").toLowerCase(),
          String(req.params.postId ?? ""),
          false,
        );
      } catch (err) {
        console.error("[communities] unvote failed:", err);
        return res.status(500).json({ message: "Failed to remove your vote" });
      }
    },
  );

  /** Post ids this member has upvoted, so the board opens with the right state. */
  app.get("/api/communities/:slug/my-votes", requireCommunityMember, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.params.slug).toLowerCase();
      const loaded = await loadPublishedCommunity(slug);
      if (!loaded) return res.status(404).json({ message: "Community not found" });
      const identity = communityMemberIdentity(req, loaded.row.id);
      if (!identity) return res.json({ postIds: [] });
      const rows = await db
        .select({ postId: communityPostLikes.postId })
        .from(communityPostLikes)
        .innerJoin(communityPosts, eq(communityPosts.id, communityPostLikes.postId))
        .where(
          and(
            eq(communityPosts.communityId, loaded.row.id),
            identity.kind === "user"
              ? eq(communityPostLikes.userId, identity.id)
              : eq(communityPostLikes.subscriberId, identity.id),
          ),
        )
        .limit(500);
      return res.json({ postIds: rows.map((row) => row.postId) });
    } catch (err) {
      console.error("[communities] my votes failed:", err);
      return res.status(500).json({ message: "Failed to load your votes" });
    }
  });

  /**
   * Feed post ids authored by the signed-in member. The board locks the
   * upvote on these: the author's vote is cast automatically and cannot be
   * toggled, so the control has to look inert on every visit — not just in
   * the session that published the post.
   */
  app.get("/api/communities/:slug/my-posts", requireCommunityMember, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const slug = String(req.params.slug).toLowerCase();
      const loaded = await loadPublishedCommunity(slug);
      if (!loaded) return res.status(404).json({ message: "Community not found" });
      const identity = communityMemberIdentity(req, loaded.row.id);
      if (!identity) return res.json({ postIds: [] });

      const rows = await db
        .select({ id: communityPosts.id })
        .from(communityPosts)
        .where(
          and(
            eq(communityPosts.communityId, loaded.row.id),
            identity.kind === "user"
              ? eq(communityPosts.createdBy, identity.id)
              : eq(communityPosts.subscriberId, identity.id),
          ),
        )
        .limit(500);
      return res.json({ postIds: rows.map((row) => row.id) });
    } catch (err) {
      console.error("[communities] my posts failed:", err);
      return res.status(500).json({ message: "Failed to load your posts" });
    }
  });
}
