import type { Express, NextFunction, Request, Response } from "express";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  activityEvents,
  boardStacks,
  boards,
  communities,
  emailDeliveries,
  emailSuppressions,
  feedbackComments,
  feedbackFollowers,
  feedbackItems,
  feedbackTopics,
  feedbackVotes,
  memberNotifications,
  projects,
  releaseFeedback,
  releases,
  users,
  waitlistEntries,
  waitlists,
  workspaceMembers,
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  type FeedbackItem,
  type FeedbackKind,
  type FeedbackStatus,
  type FeedbackTopic,
  type User,
  type WorkspaceMember,
} from "@shared/schema";
import {
  normalizeCommunityConfig,
  type CommunityConfig,
  type CommunityVisibility,
} from "@shared/community";
import { workspaceSiteFeedbackUrl } from "@shared/public-urls";
import { resolveCommunityAccess } from "../lib/member/access";
import { notifyProjectStakeholders } from "../lib/notifications";
import { enqueueSystemEmail } from "../lib/email-jobs";
import { apiRateLimiter, requireAuth } from "./helpers";
import { ensureProjectCommunity } from "../lib/community/defaults";
import { ensureWorkspaceMembersBackfilled } from "../lib/workspace-members";

const PUBLIC_STATUSES = ["under_review", "planned", "in_progress", "shipped", "closed"] as const;

function currentUser(req: Request): User {
  return req.user as User;
}

function initials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0]?.[0] ?? "?").toUpperCase();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function boardVisibility(config: CommunityConfig): CommunityVisibility {
  return config.visibility;
}

const PUBLIC_BOARD_TTL_MS = 30_000;
const publicBoardCache = new Map<string, { at: number; body: unknown }>();
const publicBoardInflight = new Map<string, Promise<unknown>>();

/** Drops cached public payloads after any feedback/release mutation. */
export function invalidatePublicBoardCache(): void {
  publicBoardCache.clear();
}

function setBoardReadHeaders(res: Response, cacheable: boolean): void {
  if (cacheable) {
    res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=120");
    res.set("X-Rocko-Cache", "public");
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
}

type Viewer = {
  userId: string | null;
  role: string | null;
  memberId: string | null;
  memberEmail: string | null;
  isTeam: boolean;
};

const EMPTY_VIEWER: Viewer = {
  userId: null,
  role: null,
  memberId: null,
  memberEmail: null,
  isTeam: false,
};

async function resolveViewer(
  req: Request,
  projectId: string,
  communityId: string | null,
): Promise<Viewer> {
  let userId: string | null = null;
  let role: string | null = null;
  let isTeam = false;
  if (req.user) {
    const access = await storage.canAccessProject(req.user.id, projectId);
    if (access.allowed) {
      userId = req.user.id;
      role = access.role;
      isTeam = true;
    }
  }

  let memberId: string | null = null;
  let memberEmail: string | null = null;
  const account = req.subscriber;
  if (account && (!communityId || account.communityId === communityId)) {
    if (account.workspaceMemberId) {
      const [member] = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.id, account.workspaceMemberId),
            eq(workspaceMembers.workspaceId, projectId),
            isNull(workspaceMembers.deletedAt),
          ),
        )
        .limit(1);
      if (member) {
        memberId = member.id;
        memberEmail = member.email;
      }
    }
    if (!memberId) {
      const [member] = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, projectId),
            eq(workspaceMembers.email, account.email.trim().toLowerCase()),
            isNull(workspaceMembers.deletedAt),
          ),
        )
        .limit(1);
      if (member) {
        memberId = member.id;
        memberEmail = member.email;
      }
    }
  }

  return { userId, role, memberId, memberEmail, isTeam };
}

async function loadBoardBySlug(workspaceSlug: string) {
  const [row] = await db
    .select({ project: projects, community: communities })
    .from(projects)
    .leftJoin(communities, eq(communities.projectId, projects.id))
    .where(eq(projects.slug, workspaceSlug.trim().toLowerCase()))
    .limit(1);
  return row ?? null;
}

async function loadBoardForProject(projectId: string) {
  const [row] = await db
    .select({ project: projects, community: communities })
    .from(projects)
    .leftJoin(communities, eq(communities.projectId, projects.id))
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row) return null;
  if (row.community) return row;
  const community = await ensureProjectCommunity(projectId).catch(() => null);
  if (!community) return row;
  return { project: row.project, community };
}

function boardConfig(community: { name: string; config: unknown } | null): CommunityConfig | null {
  if (!community) return null;
  return normalizeCommunityConfig(community.config, community.name);
}

async function requireReadableBoard(
  req: Request,
  res: Response,
  row: {
    project: { id: string; slug: string };
    community: { id: string; name: string; slug: string; config: unknown } | null;
  },
): Promise<{ viewer: Viewer; config: CommunityConfig } | null> {
  const config = boardConfig(row.community);
  if (!config || !row.community) {
    res.status(404).json({ message: "This feedback board is not available" });
    return null;
  }
  const viewer = await resolveViewer(req, row.project.id, row.community.id);
  if (boardVisibility(config) === "private") {
    const memberAccess = await resolveCommunityAccess(req, row.community.id);
    if (!viewer.isTeam && !memberAccess.canView) {
      res.status(403).json({
        code: "members_only",
        message: "This board is for members. Sign in to continue.",
        signInUrl: `/${row.project.slug}/c/${row.community.slug}/auth`,
      });
      return null;
    }
  }
  return { viewer, config };
}

async function requireTeamProject(
  req: Request,
  res: Response,
  write = false,
): Promise<{ projectId: string; userId: string; role: string } | null> {
  const user = req.user as User | undefined;
  if (!user) {
    res.status(401).json({ message: "Sign in to continue" });
    return null;
  }
  const projectId = String(req.params.projectId ?? "");
  const access = await storage.canAccessProject(user.id, projectId);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (write && (!access.role || !["owner", "admin", "editor"].includes(access.role))) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return { projectId, userId: user.id, role: access.role ?? "viewer" };
}

function authorOf(
  item: FeedbackItem,
  member: WorkspaceMember | null,
  user: User | null,
  includeEmail: boolean,
): {
  name: string;
  avatarUrl: string | null;
  initials: string;
  email?: string;
} {
  if (item.anonymous) {
    return { name: "Anonymous", avatarUrl: null, initials: "A" };
  }
  const name =
    member?.name?.trim() ||
    user?.displayName?.trim() ||
    user?.username?.trim() ||
    item.authorName?.trim() ||
    "Member";
  return {
    name,
    avatarUrl: member?.avatarUrl ?? user?.avatarUrl ?? null,
    initials: initials(name),
    ...(includeEmail && member?.email ? { email: member.email } : {}),
  };
}

type ItemRow = {
  item: FeedbackItem;
  topic: FeedbackTopic | null;
  member: WorkspaceMember | null;
  user: User | null;
};

function serializeItem(
  row: ItemRow,
  viewerVotes: Set<string>,
  viewerFollows: Set<string>,
  includeEmail = false,
) {
  const { item } = row;
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    body: item.body,
    status: item.status,
    visibility: item.visibility,
    pinned: item.pinned,
    anonymous: item.anonymous,
    votesCount: item.votesCount,
    commentsCount: item.commentsCount,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
    scheduledAt: item.scheduledAt ? item.scheduledAt.toISOString() : null,
    hidden: Boolean(item.hiddenAt),
    author: authorOf(item, row.member, row.user, includeEmail),
    topic: row.topic
      ? { id: row.topic.id, name: row.topic.name, slug: row.topic.slug, color: row.topic.color }
      : null,
    viewerVoted: viewerVotes.has(item.id),
    viewerFollowing: viewerFollows.has(item.id),
    releaseId: item.releaseId,
  };
}

type ListOptions = {
  workspaceId: string;
  /** Limit reads to one board; the public board always resolves the Main board. */
  boardId?: string | null;
  publicOnly: boolean;
  status?: FeedbackStatus;
  kind?: FeedbackKind;
  visibility?: "public" | "internal";
  topic?: string;
  q?: string;
  sort?: "top" | "new";
  limit?: number;
  cursor?: FeedbackCursor | null;
};

type FeedbackCursor = {
  pinned: boolean;
  votes: number;
  createdAt: string;
  id: string;
};

/** Opaque keyset cursor. Invalid input is ignored rather than erroring. */
function encodeFeedbackCursor(value: FeedbackCursor): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeFeedbackCursor(value: unknown): FeedbackCursor | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<FeedbackCursor>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.votes !== "number" ||
      typeof parsed.pinned !== "boolean"
    ) {
      return null;
    }
    return parsed as FeedbackCursor;
  } catch {
    return null;
  }
}

async function listFeedbackRows(options: ListOptions): Promise<ItemRow[]> {
  const cursor = options.cursor ?? null;
  const cursorDate = cursor ? new Date(cursor.createdAt) : null;
  const cursorValid = cursorDate && !Number.isNaN(cursorDate.getTime());

  const conditions = [
    eq(feedbackItems.workspaceId, options.workspaceId),
    ...(options.boardId ? [eq(feedbackItems.boardId, options.boardId)] : []),
    ...(options.publicOnly
      ? [
          eq(feedbackItems.visibility, "public" as const),
          isNull(feedbackItems.hiddenAt),
          or(isNull(feedbackItems.scheduledAt), lte(feedbackItems.scheduledAt, new Date())),
        ]
      : []),
    ...(options.status ? [eq(feedbackItems.status, options.status)] : []),
    ...(options.kind ? [eq(feedbackItems.kind, options.kind)] : []),
    ...(options.visibility ? [eq(feedbackItems.visibility, options.visibility)] : []),
    ...(options.topic ? [eq(feedbackTopics.slug, options.topic)] : []),
    ...(options.q
      ? [
          or(
            ilike(feedbackItems.title, `%${options.q}%`),
            ilike(feedbackItems.body, `%${options.q}%`),
          ),
        ]
      : []),
    ...(cursor && cursorValid
      ? [
          options.sort === "new"
            ? or(
                sql`${feedbackItems.pinned} < ${cursor.pinned}`,
                and(
                  eq(feedbackItems.pinned, cursor.pinned),
                  lt(feedbackItems.createdAt, cursorDate as Date),
                ),
                and(
                  eq(feedbackItems.pinned, cursor.pinned),
                  eq(feedbackItems.createdAt, cursorDate as Date),
                  lt(feedbackItems.id, cursor.id),
                ),
              )!
            : or(
                sql`${feedbackItems.pinned} < ${cursor.pinned}`,
                and(
                  eq(feedbackItems.pinned, cursor.pinned),
                  lt(feedbackItems.votesCount, cursor.votes),
                ),
                and(
                  eq(feedbackItems.pinned, cursor.pinned),
                  eq(feedbackItems.votesCount, cursor.votes),
                  lt(feedbackItems.createdAt, cursorDate as Date),
                ),
                and(
                  eq(feedbackItems.pinned, cursor.pinned),
                  eq(feedbackItems.votesCount, cursor.votes),
                  eq(feedbackItems.createdAt, cursorDate as Date),
                  lt(feedbackItems.id, cursor.id),
                ),
              )!,
        ]
      : []),
  ];

  const order = options.sort === "new"
    ? [desc(feedbackItems.pinned), desc(feedbackItems.createdAt), desc(feedbackItems.id)]
    : [
        desc(feedbackItems.pinned),
        desc(feedbackItems.votesCount),
        desc(feedbackItems.createdAt),
        desc(feedbackItems.id),
      ];

  return db
    .select({
      item: feedbackItems,
      topic: feedbackTopics,
      member: workspaceMembers,
      user: users,
    })
    .from(feedbackItems)
    .leftJoin(feedbackTopics, eq(feedbackTopics.id, feedbackItems.topicId))
    .leftJoin(workspaceMembers, eq(workspaceMembers.id, feedbackItems.authorMemberId))
    .leftJoin(users, eq(users.id, feedbackItems.authorUserId))
    .where(and(...conditions))
    .orderBy(...order)
    .limit(options.limit ?? 100);
}

async function listFeedbackPage(
  options: ListOptions,
): Promise<{ rows: ItemRow[]; nextCursor: string | null }> {
  const limit = options.limit ?? 100;
  const rows = await listFeedbackRows({ ...options, limit: limit + 1 });
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last
    ? encodeFeedbackCursor({
        pinned: last.item.pinned,
        votes: last.item.votesCount,
        createdAt: last.item.createdAt.toISOString(),
        id: last.item.id,
      })
    : null;
  return { rows: pageRows, nextCursor };
}

async function viewerVoteAndFollowSets(
  viewer: Viewer,
  feedbackIds: string[],
): Promise<{ votes: Set<string>; follows: Set<string> }> {
  if (feedbackIds.length === 0 || (!viewer.memberId && !viewer.userId)) {
    return { votes: new Set(), follows: new Set() };
  }
  const voteCondition = viewer.memberId
    ? eq(feedbackVotes.workspaceMemberId, viewer.memberId)
    : eq(feedbackVotes.userId, viewer.userId as string);
  const followCondition = viewer.memberId
    ? eq(feedbackFollowers.workspaceMemberId, viewer.memberId)
    : eq(feedbackFollowers.userId, viewer.userId as string);
  const [voteRows, followRows] = await Promise.all([
    db
      .select({ feedbackId: feedbackVotes.feedbackId })
      .from(feedbackVotes)
      .where(and(inArray(feedbackVotes.feedbackId, feedbackIds), voteCondition)),
    db
      .select({ feedbackId: feedbackFollowers.feedbackId })
      .from(feedbackFollowers)
      .where(and(inArray(feedbackFollowers.feedbackId, feedbackIds), followCondition)),
  ]);
  return {
    votes: new Set(voteRows.map((row) => row.feedbackId)),
    follows: new Set(followRows.map((row) => row.feedbackId)),
  };
}

async function feedbackStats(workspaceId: string, publicOnly: boolean) {
  const conditions = [
    eq(feedbackItems.workspaceId, workspaceId),
    ...(publicOnly
      ? [
          eq(feedbackItems.visibility, "public" as const),
          isNull(feedbackItems.hiddenAt),
          or(isNull(feedbackItems.scheduledAt), lte(feedbackItems.scheduledAt, new Date())),
        ]
      : []),
  ];
  const rows = await db
    .select({
      status: feedbackItems.status,
      count: sql<number>`count(*)::int`,
      memberCount: sql<number>`count(*) filter (where ${feedbackItems.authorMemberId} is not null)::int`,
    })
    .from(feedbackItems)
    .where(and(...conditions))
    .groupBy(feedbackItems.status);
  const counts: Record<string, number> = {};
  let fromMembers = 0;
  for (const row of rows) {
    counts[row.status] = Number(row.count);
    fromMembers += Number(row.memberCount);
  }
  return {
    total: Object.values(counts).reduce((sum, value) => sum + value, 0),
    fromMembers,
    under_review: counts.under_review ?? 0,
    planned: counts.planned ?? 0,
    in_progress: counts.in_progress ?? 0,
    shipped: counts.shipped ?? 0,
    closed: counts.closed ?? 0,
  };
}

async function publicReleases(workspaceId: string, limit = 20) {
  const rows = await db
    .select()
    .from(releases)
    .where(
      and(
        eq(releases.workspaceId, workspaceId),
        eq(releases.published, true),
        or(isNull(releases.scheduledAt), lte(releases.scheduledAt, new Date())),
      ),
    )
    .orderBy(desc(releases.date), desc(releases.createdAt))
    .limit(limit);
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const links = await db
    .select({
      releaseId: releaseFeedback.releaseId,
      feedbackId: feedbackItems.id,
      title: feedbackItems.title,
      status: feedbackItems.status,
    })
    .from(releaseFeedback)
    .innerJoin(feedbackItems, eq(feedbackItems.id, releaseFeedback.feedbackId))
    .where(inArray(releaseFeedback.releaseId, ids));
  const byRelease = new Map<string, Array<{ id: string; title: string; status: string }>>();
  for (const link of links) {
    const list = byRelease.get(link.releaseId) ?? [];
    list.push({ id: link.feedbackId, title: link.title, status: link.status });
    byRelease.set(link.releaseId, list);
  }
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    date: row.date,
    tags: row.tags,
    points: row.points,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    feedback: byRelease.get(row.id) ?? [],
  }));
}

async function publicTopics(workspaceId: string) {
  return db
    .select()
    .from(feedbackTopics)
    .where(eq(feedbackTopics.workspaceId, workspaceId))
    .orderBy(asc(feedbackTopics.position), asc(feedbackTopics.name));
}

async function feedbackAudienceMemberIds(feedbackIds: string[]): Promise<string[]> {
  if (feedbackIds.length === 0) return [];
  const [items, votes, follows] = await Promise.all([
    db
      .select({ authorMemberId: feedbackItems.authorMemberId })
      .from(feedbackItems)
      .where(inArray(feedbackItems.id, feedbackIds)),
    db
      .select({ memberId: feedbackVotes.workspaceMemberId })
      .from(feedbackVotes)
      .where(inArray(feedbackVotes.feedbackId, feedbackIds)),
    db
      .select({ memberId: feedbackFollowers.workspaceMemberId })
      .from(feedbackFollowers)
      .where(inArray(feedbackFollowers.feedbackId, feedbackIds)),
  ]);
  const ids = new Set<string>();
  for (const row of items) if (row.authorMemberId) ids.add(row.authorMemberId);
  for (const row of votes) if (row.memberId) ids.add(row.memberId);
  for (const row of follows) if (row.memberId) ids.add(row.memberId);
  return [...ids];
}

export async function notifyFeedbackAudience(input: {
  projectId: string;
  feedbackIds: string[];
  kind: "status" | "release";
  type: string;
  title: string;
  body: string;
  href: string;
  workspaceSlug: string;
}) {
  try {
    const memberIds = await feedbackAudienceMemberIds(input.feedbackIds);
    if (memberIds.length === 0) return;

    const members = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          inArray(workspaceMembers.id, memberIds),
          eq(workspaceMembers.workspaceId, input.projectId),
          isNull(workspaceMembers.deletedAt),
        ),
      );

    // Unsubscribed and opted-out members receive nothing, in-app or by email.
    const reachable: WorkspaceMember[] = [];
    for (const member of members) {
      if (member.emailOptedOutAt) continue;
      const entries = await db
        .select({ status: waitlistEntries.status })
        .from(waitlistEntries)
        .where(eq(waitlistEntries.workspaceMemberId, member.id));
      if (entries.length > 0 && entries.every((entry) => entry.status === "unsubscribed")) {
        continue;
      }
      reachable.push(member);
    }
    if (reachable.length === 0) return;

    await db.insert(memberNotifications).values(
      reachable.map((member) => ({
        workspaceId: input.projectId,
        memberId: member.id,
        type: input.type,
        title: input.title,
        body: input.body,
        href: input.href,
      })),
    );

    const feedbackUrl = workspaceSiteFeedbackUrl(input.workspaceSlug);
    for (const member of reachable) {
      if (input.kind === "status" && !member.notifyStatusChanges) continue;
      if (input.kind === "release" && !member.notifyReleases) continue;
      const [suppressed] = await db
        .select({ id: emailSuppressions.id })
        .from(emailSuppressions)
        .where(eq(emailSuppressions.email, member.email))
        .limit(1);
      if (suppressed) continue;
      const text = `${input.title}\n\n${input.body}\n\nOpen the board: ${feedbackUrl}`;
      const html = `<p><strong>${escapeHtml(input.title)}</strong></p><p>${escapeHtml(input.body)}</p><p><a href="${escapeHtml(feedbackUrl)}">Open the feedback board</a></p>`;
      await enqueueSystemEmail({
        to: member.email,
        subject: input.title,
        text,
        html,
        workspaceId: input.projectId,
        memberId: member.id,
        type: input.type,
      });
    }
  } catch (error) {
    console.error("[feedback-v2] audience notification failed:", error);
  }
}

export async function recordActivity(input: {
  projectId: string;
  memberId?: string | null;
  userId?: string | null;
  type: string;
  subjectType: string;
  subjectId: string;
  payload?: Record<string, unknown>;
}) {
  try {
    await db.insert(activityEvents).values({
      workspaceId: input.projectId,
      memberId: input.memberId ?? null,
      actorUserId: input.userId ?? null,
      type: input.type,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      payload: input.payload ?? {},
    });
  } catch (error) {
    console.error("[feedback-v2] activity write failed:", error);
  }
}

const listQuerySchema = z.object({
  status: z.enum(PUBLIC_STATUSES).optional(),
  kind: z.enum(FEEDBACK_KINDS).optional(),
  visibility: z.enum(["public", "internal"]).optional(),
  topic: z.string().trim().min(1).max(80).optional(),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(["top", "new"]).default("top"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(512).optional(),
});

const commentsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(512).optional(),
});

type TimestampCursor = { createdAt: string; id: string };

function encodeTimestampCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString("base64url");
}

function decodeTimestampCursor(value: unknown): TimestampCursor | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<TimestampCursor>;
    if (typeof parsed.id !== "string" || typeof parsed.createdAt !== "string") return null;
    if (Number.isNaN(new Date(parsed.createdAt).getTime())) return null;
    return parsed as TimestampCursor;
  } catch {
    return null;
  }
}

const createFeedbackSchema = z.object({
  title: z.string().trim().min(3, "Add a title").max(140),
  body: z.string().trim().max(4000).default(""),
  kind: z.enum(FEEDBACK_KINDS).default("idea"),
  anonymous: z.boolean().optional().default(false),
  topicId: z.string().uuid().nullable().optional(),
});

const commentSchema = z.object({
  body: z.string().trim().min(1, "Write a comment").max(4000),
  parentId: z.string().uuid().nullable().optional(),
  anonymous: z.boolean().optional().default(false),
  internal: z.boolean().optional().default(false),
});

const patchFeedbackSchema = z.object({
  status: z.enum(FEEDBACK_STATUSES).optional(),
  visibility: z.enum(["public", "internal"]).optional(),
  kind: z.enum(FEEDBACK_KINDS).optional(),
  title: z.string().trim().min(1).max(140).optional(),
  body: z.string().trim().max(4000).optional(),
  topicId: z.string().uuid().nullable().optional(),
  pinned: z.boolean().optional(),
  hidden: z.boolean().optional(),
  releaseId: z.string().uuid().nullable().optional(),
});

const releaseSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(140),
  body: z.string().trim().max(6000).default(""),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
  points: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  published: z.boolean().default(false),
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
  feedbackIds: z.array(z.string().uuid()).max(200).default([]),
});

async function loadFeedbackItem(workspaceId: string, feedbackId: string) {
  const [row] = await db
    .select({
      item: feedbackItems,
      topic: feedbackTopics,
      member: workspaceMembers,
      user: users,
    })
    .from(feedbackItems)
    .leftJoin(feedbackTopics, eq(feedbackTopics.id, feedbackItems.topicId))
    .leftJoin(workspaceMembers, eq(workspaceMembers.id, feedbackItems.authorMemberId))
    .leftJoin(users, eq(users.id, feedbackItems.authorUserId))
    .where(and(eq(feedbackItems.id, feedbackId), eq(feedbackItems.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

async function defaultBoardId(projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: boards.id })
    .from(boards)
    .where(and(eq(boards.projectId, projectId), eq(boards.isDefault, true)))
    .limit(1);
  return row?.id ?? null;
}

/** Public feedback links always resolve the Main board; other boards are scoped. */
async function loadPublicFeedbackItem(projectId: string, feedbackId: string) {
  const item = await loadFeedbackItem(projectId, feedbackId);
  if (!item) return null;
  if (!item.item.boardId) return item;
  const mainBoardId = await defaultBoardId(projectId);
  return item.item.boardId === mainBoardId ? item : null;
}

export async function replaceReleaseFeedback(releaseId: string, feedbackIds: string[]) {
  await db.delete(releaseFeedback).where(eq(releaseFeedback.releaseId, releaseId));
  if (feedbackIds.length > 0) {
    await db
      .insert(releaseFeedback)
      .values(feedbackIds.map((feedbackId) => ({ releaseId, feedbackId })))
      .onConflictDoNothing();
  }
}

export async function publishRelease(
  workspaceId: string,
  workspaceSlug: string,
  releaseId: string,
  actorUserId: string | null,
) {
  const [release] = await db
    .select()
    .from(releases)
    .where(and(eq(releases.id, releaseId), eq(releases.workspaceId, workspaceId)))
    .limit(1);
  if (!release) return null;

  const now = new Date();
  await db
    .update(releases)
    .set({ published: true, publishedAt: release.publishedAt ?? now, updatedAt: now })
    .where(eq(releases.id, releaseId));
  invalidatePublicBoardCache();

  const links = await db
    .select({ feedbackId: releaseFeedback.feedbackId })
    .from(releaseFeedback)
    .where(eq(releaseFeedback.releaseId, releaseId));
  const feedbackIds = links.map((link) => link.feedbackId);
  if (feedbackIds.length > 0) {
    await db
      .update(feedbackItems)
      .set({ status: "shipped", releaseId, updatedAt: now })
      .where(and(eq(feedbackItems.workspaceId, workspaceId), inArray(feedbackItems.id, feedbackIds)));
    await recordActivity({
      projectId: workspaceId,
      userId: actorUserId,
      type: "release.published",
      subjectType: "release",
      subjectId: releaseId,
      payload: { feedbackIds, title: release.title },
    });
    await notifyFeedbackAudience({
      projectId: workspaceId,
      feedbackIds,
      kind: "release",
      type: "feedback.release",
      title: `${release.title} is live`,
      body: `The release shipped ${feedbackIds.length} item${feedbackIds.length === 1 ? "" : "s"} you follow or voted for.`,
      href: "/boards/changelog",
      workspaceSlug,
    });
  }
  return release;
}

export function registerFeedbackV2Routes(app: Express): void {
  /* ── Public board ───────────────────────────────────────────────────── */

  app.get("/api/public/workspaces/:workspaceSlug/site", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const [waitlist] = await db
        .select({ slug: waitlists.slug })
        .from(waitlists)
        .where(and(eq(waitlists.projectId, row.project.id), eq(waitlists.status, "published")))
        .orderBy(desc(waitlists.publishedAt))
        .limit(1);
      const live = row.project.stage === "live";
      return res.json({
        workspace: {
          slug: row.project.slug,
          name: row.project.name,
          stage: live ? "live" : "collect",
          logoUrl: row.project.logoUrl,
          brandColor: row.project.brandColor,
          hideBranding: row.project.hideBranding,
          waitlistSlug: waitlist?.slug ?? null,
        },
        defaultPath: live
          ? `/${row.project.slug}/feedback`
          : waitlist
            ? `/${row.project.slug}/w/${waitlist.slug}`
            : `/${row.project.slug}/feedback`,
      });
    } catch (error) {
      console.error("[feedback-v2] workspace site failed:", error);
      return res.status(500).json({ message: "Failed to load workspace" });
    }
  });

  app.get("/api/public/workspaces/:workspaceSlug/feedback", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const readable = await requireReadableBoard(req, res, row);
      if (!readable) return;
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ message: "Invalid filters" });

      const mainBoardId = await defaultBoardId(row.project.id);
      const cacheable =
        boardVisibility(readable.config) === "public" &&
        !readable.viewer.memberId &&
        !readable.viewer.userId;
      const buildPayload = async () => {
        const rows = await listFeedbackPage({
          workspaceId: row.project.id,
          boardId: mainBoardId,
          publicOnly: true,
          status: parsed.data.status,
          kind: parsed.data.kind,
          topic: parsed.data.topic,
          q: parsed.data.q,
          sort: parsed.data.sort,
          limit: parsed.data.limit,
          cursor: decodeFeedbackCursor(parsed.data.cursor),
        });
        const [viewerState, topics, stats, releases] = await Promise.all([
          viewerVoteAndFollowSets(
            readable.viewer,
            rows.rows.map((item) => item.item.id),
          ),
          publicTopics(row.project.id),
          feedbackStats(row.project.id, true),
          publicReleases(row.project.id, 5),
        ]);
        return {
          workspace: {
            slug: row.project.slug,
            name: row.project.name,
            logoUrl: row.project.logoUrl,
            brandColor: row.project.brandColor,
            hideBranding: row.project.hideBranding,
            visibility: boardVisibility(readable.config),
            communitySlug: row.community?.slug ?? null,
          },
          viewer: {
            signedIn: Boolean(readable.viewer.memberId || readable.viewer.userId),
            isTeam: readable.viewer.isTeam,
            memberId: readable.viewer.memberId,
          },
          topics,
          items: rows.rows.map((item) => serializeItem(item, viewerState.votes, viewerState.follows)),
          nextCursor: rows.nextCursor,
          stats,
          releases,
        };
      };

      if (!cacheable) {
        setBoardReadHeaders(res, false);
        return res.json(await buildPayload());
      }

      const key = `${row.project.slug}:${JSON.stringify(parsed.data)}`;
      const cached = publicBoardCache.get(key);
      if (cached && Date.now() - cached.at < PUBLIC_BOARD_TTL_MS) {
        setBoardReadHeaders(res, true);
        return res.json(cached.body);
      }
      let pending = publicBoardInflight.get(key);
      if (!pending) {
        pending = buildPayload().finally(() => publicBoardInflight.delete(key));
        publicBoardInflight.set(key, pending);
      }
      const body = await pending;
      publicBoardCache.set(key, { at: Date.now(), body });
      setBoardReadHeaders(res, true);
      return res.json(body);
    } catch (error) {
      console.error("[feedback-v2] public board failed:", error);
      return res.status(500).json({ message: "Failed to load feedback" });
    }
  });

  app.get("/api/public/workspaces/:workspaceSlug/feedback/:id/comments", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const readable = await requireReadableBoard(req, res, row);
      if (!readable) return;
      const loaded = await loadPublicFeedbackItem(row.project.id, String(req.params.id));
      if (!loaded || loaded.item.visibility !== "public" || loaded.item.hiddenAt) {
        return res.status(404).json({ message: "Feedback not found" });
      }
      const parsed = commentsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ message: "Invalid comments query" });
      const cursor = decodeTimestampCursor(parsed.data.cursor);
      const cursorDate = cursor ? new Date(cursor.createdAt) : null;
      const limit = parsed.data.limit;
      const rows = await db
        .select({
          comment: feedbackComments,
          member: workspaceMembers,
          user: users,
        })
        .from(feedbackComments)
        .leftJoin(workspaceMembers, eq(workspaceMembers.id, feedbackComments.workspaceMemberId))
        .leftJoin(users, eq(users.id, feedbackComments.authorUserId))
        .where(
          and(
            eq(feedbackComments.feedbackId, loaded.item.id),
            eq(feedbackComments.internal, false),
            isNull(feedbackComments.hiddenAt),
            ...(cursor && cursorDate
              ? [
                  or(
                    gt(feedbackComments.createdAt, cursorDate),
                    and(
                      eq(feedbackComments.createdAt, cursorDate),
                      gt(feedbackComments.id, cursor.id),
                    ),
                  )!,
                ]
              : []),
          ),
        )
        .orderBy(asc(feedbackComments.createdAt), asc(feedbackComments.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const last = pageRows[pageRows.length - 1];
      return res.json({
        comments: pageRows.map((row) => ({
          id: row.comment.id,
          body: row.comment.body,
          parentId: row.comment.parentId,
          createdAt: row.comment.createdAt.toISOString(),
          author: authorOf(
            { ...loaded.item, anonymous: row.comment.anonymous, authorName: row.comment.authorName },
            row.member,
            row.user,
            false,
          ),
        })),
        nextCursor: hasMore && last ? encodeTimestampCursor(last.comment.createdAt, last.comment.id) : null,
      });
    } catch (error) {
      console.error("[feedback-v2] comments load failed:", error);
      return res.status(500).json({ message: "Failed to load comments" });
    }
  });

  app.post(
    "/api/public/workspaces/:workspaceSlug/feedback",
    apiRateLimiter,
    async (req, res) => {
      try {
        const row = await loadBoardBySlug(String(req.params.workspaceSlug));
        if (!row) return res.status(404).json({ message: "Workspace not found" });
        const readable = await requireReadableBoard(req, res, row);
        if (!readable) return;
        const parsed = createFeedbackSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const viewer = readable.viewer;
        if (!viewer.isTeam && !viewer.memberId) {
          return res.status(401).json({
            code: "member_auth_required",
            message: "Sign in as a member to post feedback.",
          });
        }
        if (!viewer.isTeam && !readable.config.membersCanPost) {
          return res.status(403).json({
            code: "posting_disabled",
            message: "This board is read-only right now.",
          });
        }
        if (parsed.data.topicId) {
          const [topic] = await db
            .select({ id: feedbackTopics.id })
            .from(feedbackTopics)
            .where(
              and(
                eq(feedbackTopics.id, parsed.data.topicId),
                eq(feedbackTopics.workspaceId, row.project.id),
              ),
            )
            .limit(1);
          if (!topic) return res.status(400).json({ message: "Unknown topic" });
        }
        const anonymous = Boolean(parsed.data.anonymous && readable.config.anonymousPosting);
        const mainBoardId = await defaultBoardId(row.project.id);
        let stackId: string | null = null;
        if (mainBoardId && parsed.data.topicId) {
          const [stack] = await db
            .select({ id: boardStacks.id })
            .from(boardStacks)
            .where(
              and(
                eq(boardStacks.boardId, mainBoardId),
                eq(boardStacks.id, parsed.data.topicId),
              ),
            )
            .limit(1);
          stackId = stack?.id ?? null;
        }
        const [created] = await db
          .insert(feedbackItems)
          .values({
            workspaceId: row.project.id,
            boardId: mainBoardId,
            stackId,
            authorMemberId: viewer.memberId,
            authorUserId: viewer.userId,
            authorName: viewer.isTeam ? currentUser(req).displayName ?? currentUser(req).username : null,
            anonymous,
            kind: parsed.data.kind,
            title: parsed.data.title,
            body: parsed.data.body,
            status: "under_review",
            visibility: "public",
            topicId: parsed.data.topicId ?? null,
            source: viewer.isTeam ? "owner" : "member",
          })
          .returning();
        if (!created) return res.status(500).json({ message: "Could not create feedback" });
        invalidatePublicBoardCache();
        await recordActivity({
          projectId: row.project.id,
          memberId: viewer.memberId,
          userId: viewer.userId,
          type: "feedback.created",
          subjectType: "feedback",
          subjectId: created.id,
          payload: { title: created.title },
        });
        await notifyProjectStakeholders(row.project.id, {
          type: "feedback",
          title: "New feedback",
          body: created.title,
          href: "/boards/feedback",
        });
        const [loaded] = await listFeedbackRows({
          workspaceId: row.project.id,
          publicOnly: false,
          limit: 100,
        }).then((rows) => rows.filter((item) => item.item.id === created.id));
        return res.status(201).json({
          item: loaded
            ? serializeItem(loaded, new Set([created.id]), new Set(), true)
            : { id: created.id },
        });
      } catch (error) {
        console.error("[feedback-v2] submit failed:", error);
        return res.status(500).json({ message: "Failed to create feedback" });
      }
    },
  );

  app.post(
    "/api/public/workspaces/:workspaceSlug/feedback/:id/vote",
    apiRateLimiter,
    async (req, res) => {
      try {
        const row = await loadBoardBySlug(String(req.params.workspaceSlug));
        if (!row) return res.status(404).json({ message: "Workspace not found" });
        const readable = await requireReadableBoard(req, res, row);
        if (!readable) return;
        const viewer = readable.viewer;
        if (!viewer.memberId && !viewer.userId) {
          return res.status(401).json({ code: "member_auth_required", message: "Sign in to vote." });
        }
        const loaded = await loadPublicFeedbackItem(row.project.id, String(req.params.id));
        if (
          !loaded ||
          loaded.item.visibility !== "public" ||
          loaded.item.hiddenAt ||
          (loaded.item.scheduledAt && loaded.item.scheduledAt > new Date() && !viewer.isTeam)
        ) {
          return res.status(404).json({ message: "Feedback not found" });
        }
        const where = viewer.memberId
          ? and(
              eq(feedbackVotes.feedbackId, loaded.item.id),
              eq(feedbackVotes.workspaceMemberId, viewer.memberId),
            )
          : and(
              eq(feedbackVotes.feedbackId, loaded.item.id),
              eq(feedbackVotes.userId, viewer.userId as string),
            );
        const [existing] = await db.select().from(feedbackVotes).where(where).limit(1);
        if (existing) {
          await db.delete(feedbackVotes).where(eq(feedbackVotes.id, existing.id));
        } else {
          await db.insert(feedbackVotes).values({
            feedbackId: loaded.item.id,
            workspaceMemberId: viewer.memberId,
            userId: viewer.memberId ? null : viewer.userId,
          });
        }
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(feedbackVotes)
          .where(eq(feedbackVotes.feedbackId, loaded.item.id));
        await db
          .update(feedbackItems)
          .set({ votesCount: Number(count), updatedAt: new Date() })
          .where(eq(feedbackItems.id, loaded.item.id));
        invalidatePublicBoardCache();
        return res.json({ voted: !existing, votesCount: Number(count) });
      } catch (error) {
        console.error("[feedback-v2] vote failed:", error);
        return res.status(500).json({ message: "Failed to vote" });
      }
    },
  );

  app.post(
    "/api/public/workspaces/:workspaceSlug/feedback/:id/comments",
    apiRateLimiter,
    async (req, res) => {
      try {
        const row = await loadBoardBySlug(String(req.params.workspaceSlug));
        if (!row) return res.status(404).json({ message: "Workspace not found" });
        const readable = await requireReadableBoard(req, res, row);
        if (!readable) return;
        const parsed = commentSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const viewer = readable.viewer;
        if (!viewer.memberId && !viewer.userId) {
          return res.status(401).json({ code: "member_auth_required", message: "Sign in to comment." });
        }
        if (!viewer.isTeam && !readable.config.membersCanPost) {
          return res.status(403).json({ code: "posting_disabled", message: "Comments are closed." });
        }
        const loaded = await loadPublicFeedbackItem(row.project.id, String(req.params.id));
        if (!loaded || loaded.item.visibility !== "public" || loaded.item.hiddenAt) {
          return res.status(404).json({ message: "Feedback not found" });
        }
        const authorName = viewer.isTeam
          ? currentUser(req).displayName ?? currentUser(req).username
          : loaded.member?.name ?? "Member";
        const [comment] = await db
          .insert(feedbackComments)
          .values({
            feedbackId: loaded.item.id,
            parentId: parsed.data.parentId ?? null,
            workspaceMemberId: viewer.memberId,
            authorUserId: viewer.userId,
            authorName,
            anonymous: Boolean(parsed.data.anonymous && readable.config.anonymousPosting),
            body: parsed.data.body,
          })
          .returning();
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(feedbackComments)
          .where(
            and(
              eq(feedbackComments.feedbackId, loaded.item.id),
              eq(feedbackComments.internal, false),
              isNull(feedbackComments.hiddenAt),
            ),
          );
        await db
          .update(feedbackItems)
          .set({ commentsCount: Number(count), updatedAt: new Date() })
          .where(eq(feedbackItems.id, loaded.item.id));
        invalidatePublicBoardCache();
        if (loaded.item.authorMemberId && loaded.item.authorMemberId !== viewer.memberId) {
          await db.insert(memberNotifications).values({
            workspaceId: row.project.id,
            memberId: loaded.item.authorMemberId,
            type: "feedback.comment",
            title: "New comment on your feedback",
            body: parsed.data.body.slice(0, 180),
            href: "/boards/feedback",
          });
        }
        return res.status(201).json({ id: comment?.id, commentsCount: Number(count) });
      } catch (error) {
        console.error("[feedback-v2] comment failed:", error);
        return res.status(500).json({ message: "Failed to comment" });
      }
    },
  );

  app.post(
    "/api/public/workspaces/:workspaceSlug/feedback/:id/follow",
    apiRateLimiter,
    async (req, res) => {
      try {
        const row = await loadBoardBySlug(String(req.params.workspaceSlug));
        if (!row) return res.status(404).json({ message: "Workspace not found" });
        const readable = await requireReadableBoard(req, res, row);
        if (!readable) return;
        const viewer = readable.viewer;
        if (!viewer.memberId && !viewer.userId) {
          return res.status(401).json({ code: "member_auth_required", message: "Sign in to follow." });
        }
        const loaded = await loadPublicFeedbackItem(row.project.id, String(req.params.id));
        if (!loaded || loaded.item.visibility !== "public" || loaded.item.hiddenAt) {
          return res.status(404).json({ message: "Feedback not found" });
        }
        const where = viewer.memberId
          ? and(
              eq(feedbackFollowers.feedbackId, loaded.item.id),
              eq(feedbackFollowers.workspaceMemberId, viewer.memberId),
            )
          : and(
              eq(feedbackFollowers.feedbackId, loaded.item.id),
              eq(feedbackFollowers.userId, viewer.userId as string),
            );
        const [existing] = await db.select().from(feedbackFollowers).where(where).limit(1);
        if (existing) {
          await db.delete(feedbackFollowers).where(eq(feedbackFollowers.id, existing.id));
        } else {
          await db.insert(feedbackFollowers).values({
            feedbackId: loaded.item.id,
            workspaceMemberId: viewer.memberId,
            userId: viewer.memberId ? null : viewer.userId,
          });
        }
        invalidatePublicBoardCache();
        return res.json({ following: !existing });
      } catch (error) {
        console.error("[feedback-v2] follow failed:", error);
        return res.status(500).json({ message: "Failed to follow" });
      }
    },
  );

  app.get("/api/public/workspaces/:workspaceSlug/roadmap", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const readable = await requireReadableBoard(req, res, row);
      if (!readable) return;
      setBoardReadHeaders(
        res,
        boardVisibility(readable.config) === "public" &&
          !readable.viewer.memberId &&
          !readable.viewer.userId,
      );
      const rows = await listFeedbackRows({
        workspaceId: row.project.id,
        publicOnly: true,
        limit: 100,
        sort: "top",
      });
      const { votes, follows } = await viewerVoteAndFollowSets(
        readable.viewer,
        rows.map((item) => item.item.id),
      );
      const items = rows
        .filter((row) => ["planned", "in_progress", "shipped"].includes(row.item.status))
        .map((row) => serializeItem(row, votes, follows));
      return res.json({
        workspace: {
          slug: row.project.slug,
          name: row.project.name,
          logoUrl: row.project.logoUrl,
          brandColor: row.project.brandColor,
          hideBranding: row.project.hideBranding,
          visibility: boardVisibility(readable.config),
          communitySlug: row.community?.slug ?? null,
        },
        items,
      });
    } catch (error) {
      console.error("[feedback-v2] roadmap failed:", error);
      return res.status(500).json({ message: "Failed to load roadmap" });
    }
  });

  app.get("/api/public/workspaces/:workspaceSlug/releases", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const readable = await requireReadableBoard(req, res, row);
      if (!readable) return;
      setBoardReadHeaders(
        res,
        boardVisibility(readable.config) === "public" &&
          !readable.viewer.memberId &&
          !readable.viewer.userId,
      );
      return res.json({
        workspace: {
          slug: row.project.slug,
          name: row.project.name,
          logoUrl: row.project.logoUrl,
          brandColor: row.project.brandColor,
          hideBranding: row.project.hideBranding,
        },
        releases: await publicReleases(row.project.id, 100),
      });
    } catch (error) {
      console.error("[feedback-v2] releases failed:", error);
      return res.status(500).json({ message: "Failed to load releases" });
    }
  });

  app.get("/api/public/workspaces/:workspaceSlug/notifications", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const viewer = await resolveViewer(req, row.project.id, row.community?.id ?? null);
      if (!viewer.memberId) return res.status(401).json({ message: "Sign in as a member" });
      const list = await db
        .select()
        .from(memberNotifications)
        .where(eq(memberNotifications.memberId, viewer.memberId))
        .orderBy(desc(memberNotifications.createdAt))
        .limit(30);
      const unread = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(memberNotifications)
        .where(and(eq(memberNotifications.memberId, viewer.memberId), isNull(memberNotifications.readAt)));
      return res.json({
        notifications: list,
        unreadCount: Number(unread[0]?.count ?? 0),
      });
    } catch (error) {
      console.error("[feedback-v2] member notifications failed:", error);
      return res.status(500).json({ message: "Failed to load notifications" });
    }
  });

  app.post("/api/public/workspaces/:workspaceSlug/notifications/read", async (req, res) => {
    try {
      const row = await loadBoardBySlug(String(req.params.workspaceSlug));
      if (!row) return res.status(404).json({ message: "Workspace not found" });
      const viewer = await resolveViewer(req, row.project.id, row.community?.id ?? null);
      if (!viewer.memberId) return res.status(401).json({ message: "Sign in as a member" });
      await db
        .update(memberNotifications)
        .set({ readAt: new Date() })
        .where(eq(memberNotifications.memberId, viewer.memberId));
      return res.json({ ok: true });
    } catch (error) {
      console.error("[feedback-v2] member notifications read failed:", error);
      return res.status(500).json({ message: "Failed to update notifications" });
    }
  });

  /* ── Owner inbox ────────────────────────────────────────────────────── */

  app.get("/api/workspaces/:projectId/feedback", requireAuth, async (req, res) => {
    try {
      const team = await requireTeamProject(req, res);
      if (!team) return;
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ message: "Invalid filters" });
      const rows = await listFeedbackPage({
        workspaceId: team.projectId,
        publicOnly: false,
        status: parsed.data.status,
        kind: parsed.data.kind,
        visibility: parsed.data.visibility,
        topic: parsed.data.topic,
        q: parsed.data.q,
        sort: parsed.data.sort,
        limit: parsed.data.limit,
        cursor: decodeFeedbackCursor(parsed.data.cursor),
      });
      return res.json({
        items: rows.rows.map((row) => serializeItem(row, new Set(), new Set(), true)),
        nextCursor: rows.nextCursor,
        topics: await publicTopics(team.projectId),
        stats: await feedbackStats(team.projectId, false),
      });
    } catch (error) {
      console.error("[feedback-v2] inbox failed:", error);
      return res.status(500).json({ message: "Failed to load feedback" });
    }
  });

  app.patch(
    "/api/workspaces/:projectId/feedback/:id",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        const parsed = patchFeedbackSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const loaded = await loadFeedbackItem(team.projectId, String(req.params.id));
        if (!loaded) return res.status(404).json({ message: "Feedback not found" });
        if (parsed.data.releaseId) {
          const [release] = await db
            .select({ id: releases.id })
            .from(releases)
            .where(
              and(
                eq(releases.id, parsed.data.releaseId),
                eq(releases.workspaceId, team.projectId),
              ),
            )
            .limit(1);
          if (!release) return res.status(400).json({ message: "Unknown release" });
        }
        const patch: Partial<FeedbackItem> = { updatedAt: new Date() };
        if (parsed.data.status !== undefined) patch.status = parsed.data.status;
        if (parsed.data.visibility !== undefined) patch.visibility = parsed.data.visibility;
        if (parsed.data.kind !== undefined) patch.kind = parsed.data.kind;
        if (parsed.data.title !== undefined) patch.title = parsed.data.title;
        if (parsed.data.body !== undefined) patch.body = parsed.data.body;
        if (parsed.data.topicId !== undefined) patch.topicId = parsed.data.topicId;
        if (parsed.data.pinned !== undefined) patch.pinned = parsed.data.pinned;
        if (parsed.data.hidden !== undefined) {
          patch.hiddenAt = parsed.data.hidden ? new Date() : null;
          patch.hiddenByUserId = parsed.data.hidden ? team.userId : null;
        }
        if (parsed.data.releaseId !== undefined) patch.releaseId = parsed.data.releaseId;
        const [updated] = await db
          .update(feedbackItems)
          .set(patch)
          .where(eq(feedbackItems.id, loaded.item.id))
          .returning();
        if (parsed.data.releaseId) {
          await db
            .insert(releaseFeedback)
            .values({ releaseId: parsed.data.releaseId, feedbackId: loaded.item.id })
            .onConflictDoNothing();
        }
        invalidatePublicBoardCache();
        const statusChanged =
          parsed.data.status !== undefined && parsed.data.status !== loaded.item.status;
        if (statusChanged && updated) {
          await recordActivity({
            projectId: team.projectId,
            userId: team.userId,
            type: "feedback.status_changed",
            subjectType: "feedback",
            subjectId: updated.id,
            payload: { from: loaded.item.status, to: updated.status },
          });
          const [project] = await db
            .select({ slug: projects.slug })
            .from(projects)
            .where(eq(projects.id, team.projectId))
            .limit(1);
          if (project) {
            await notifyFeedbackAudience({
              projectId: team.projectId,
              feedbackIds: [updated.id],
              kind: "status",
              type: "feedback.status",
              title: "Feedback status changed",
              body: `${updated.title} is now ${updated.status.replace(/_/g, " ")}.`,
              href: "/boards/feedback",
              workspaceSlug: project.slug,
            });
          }
        }
        return res.json({
          item: updated
            ? serializeItem(
                { ...loaded, item: updated },
                new Set(),
                new Set(),
                true,
              )
            : null,
        });
      } catch (error) {
        console.error("[feedback-v2] feedback patch failed:", error);
        return res.status(500).json({ message: "Failed to update feedback" });
      }
    },
  );

  app.post(
    "/api/workspaces/:projectId/feedback/:id/comments",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        const parsed = commentSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const loaded = await loadFeedbackItem(team.projectId, String(req.params.id));
        if (!loaded) return res.status(404).json({ message: "Feedback not found" });
        const user = currentUser(req);
        const [comment] = await db
          .insert(feedbackComments)
          .values({
            feedbackId: loaded.item.id,
            parentId: parsed.data.parentId ?? null,
            authorUserId: team.userId,
            authorName: user.displayName ?? user.username,
            body: parsed.data.body,
            internal: parsed.data.internal,
          })
          .returning();
        invalidatePublicBoardCache();
        return res.status(201).json({ id: comment?.id, internal: parsed.data.internal });
      } catch (error) {
        console.error("[feedback-v2] owner comment failed:", error);
        return res.status(500).json({ message: "Failed to add note" });
      }
    },
  );

  /* ── Releases ───────────────────────────────────────────────────────── */

  app.get("/api/workspaces/:projectId/releases", requireAuth, async (req, res) => {
    try {
      const team = await requireTeamProject(req, res);
      if (!team) return;
      const rows = await db
        .select()
        .from(releases)
        .where(eq(releases.workspaceId, team.projectId))
        .orderBy(desc(releases.date), desc(releases.createdAt));
      const ids = rows.map((row) => row.id);
      const links = ids.length
        ? await db
            .select({
              releaseId: releaseFeedback.releaseId,
              feedbackId: feedbackItems.id,
              title: feedbackItems.title,
              status: feedbackItems.status,
            })
            .from(releaseFeedback)
            .innerJoin(feedbackItems, eq(feedbackItems.id, releaseFeedback.feedbackId))
            .where(inArray(releaseFeedback.releaseId, ids))
        : [];
      const byRelease = new Map<string, Array<{ id: string; title: string; status: string }>>();
      for (const link of links) {
        const list = byRelease.get(link.releaseId) ?? [];
        list.push({ id: link.feedbackId, title: link.title, status: link.status });
        byRelease.set(link.releaseId, list);
      }
      return res.json({
        releases: rows.map((row) => ({
          id: row.id,
          title: row.title,
          body: row.body,
          date: row.date,
          tags: row.tags,
          points: row.points,
          published: row.published,
          publishedAt: row.publishedAt?.toISOString() ?? null,
          scheduledAt: row.scheduledAt?.toISOString() ?? null,
          feedback: byRelease.get(row.id) ?? [],
        })),
      });
    } catch (error) {
      console.error("[feedback-v2] releases load failed:", error);
      return res.status(500).json({ message: "Failed to load releases" });
    }
  });

  app.post(
    "/api/workspaces/:projectId/releases",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        const parsed = releaseSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const [project] = await db
          .select({ slug: projects.slug })
          .from(projects)
          .where(eq(projects.id, team.projectId))
          .limit(1);
        const now = new Date();
        const [created] = await db
          .insert(releases)
          .values({
            workspaceId: team.projectId,
            createdByUserId: team.userId,
            title: parsed.data.title,
            body: parsed.data.body,
            date: parsed.data.date ?? now.toISOString().slice(0, 10),
            tags: parsed.data.tags,
            points: parsed.data.points,
            published: parsed.data.published,
            publishedAt: parsed.data.published ? now : null,
            scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
          })
          .returning();
        if (!created) return res.status(500).json({ message: "Could not create release" });
        await replaceReleaseFeedback(created.id, parsed.data.feedbackIds);
        if (parsed.data.published && project) {
          await publishRelease(team.projectId, project.slug, created.id, team.userId);
        }
        invalidatePublicBoardCache();
        return res.status(201).json({ id: created.id });
      } catch (error) {
        console.error("[feedback-v2] release create failed:", error);
        return res.status(500).json({ message: "Failed to create release" });
      }
    },
  );

  app.patch(
    "/api/workspaces/:projectId/releases/:id",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        const parsed = releaseSchema.partial().safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const [existing] = await db
          .select()
          .from(releases)
          .where(
            and(
              eq(releases.id, String(req.params.id)),
              eq(releases.workspaceId, team.projectId),
            ),
          )
          .limit(1);
        if (!existing) return res.status(404).json({ message: "Release not found" });
        const patch: Record<string, unknown> = { updatedAt: new Date() };
        if (parsed.data.title !== undefined) patch.title = parsed.data.title;
        if (parsed.data.body !== undefined) patch.body = parsed.data.body;
        if (parsed.data.date !== undefined) patch.date = parsed.data.date;
        if (parsed.data.tags !== undefined) patch.tags = parsed.data.tags;
        if (parsed.data.points !== undefined) patch.points = parsed.data.points;
        if (parsed.data.scheduledAt !== undefined) {
          patch.scheduledAt = parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null;
        }
        if (parsed.data.published !== undefined) patch.published = parsed.data.published;
        await db.update(releases).set(patch).where(eq(releases.id, existing.id));
        if (parsed.data.feedbackIds) {
          await replaceReleaseFeedback(existing.id, parsed.data.feedbackIds);
        }
        invalidatePublicBoardCache();
        if (parsed.data.published) {
          const [project] = await db
            .select({ slug: projects.slug })
            .from(projects)
            .where(eq(projects.id, team.projectId))
            .limit(1);
          if (project) await publishRelease(team.projectId, project.slug, existing.id, team.userId);
        }
        return res.json({ ok: true });
      } catch (error) {
        console.error("[feedback-v2] release update failed:", error);
        return res.status(500).json({ message: "Failed to update release" });
      }
    },
  );

  app.post(
    "/api/workspaces/:projectId/releases/:id/publish",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        const [project] = await db
          .select({ slug: projects.slug })
          .from(projects)
          .where(eq(projects.id, team.projectId))
          .limit(1);
        if (!project) return res.status(404).json({ message: "Workspace not found" });
        const published = await publishRelease(
          team.projectId,
          project.slug,
          String(req.params.id),
          team.userId,
        );
        if (!published) return res.status(404).json({ message: "Release not found" });
        return res.json({ ok: true });
      } catch (error) {
        console.error("[feedback-v2] release publish failed:", error);
        return res.status(500).json({ message: "Failed to publish release" });
      }
    },
  );

  app.delete(
    "/api/workspaces/:projectId/releases/:id",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        await db
          .delete(releases)
          .where(
            and(
              eq(releases.id, String(req.params.id)),
              eq(releases.workspaceId, team.projectId),
            ),
          );
        invalidatePublicBoardCache();
        return res.json({ ok: true });
      } catch (error) {
        console.error("[feedback-v2] release delete failed:", error);
        return res.status(500).json({ message: "Failed to delete release" });
      }
    },
  );

  /* ── Members ────────────────────────────────────────────────────────── */

  app.get("/api/workspaces/:projectId/members", requireAuth, async (req, res) => {
    try {
      const team = await requireTeamProject(req, res);
      if (!team) return;
      await ensureWorkspaceMembersBackfilled(team.projectId);
      const q = String(req.query.q ?? "").trim().toLowerCase();
      const limit = Math.min(Math.max(Number(req.query.limit ?? 100), 1), 500);
      const cursor = decodeTimestampCursor(req.query.cursor);
      const pattern = `%${q}%`;
      const result = await db.execute<{
        id: string;
        email: string;
        name: string | null;
        avatar_url: string | null;
        source: string;
        created_at: Date;
        last_seen_at: Date | null;
        waitlist_entries: number;
        feedback_count: number;
        latest_waitlist_status: string | null;
      }>(sql`
        select
          wm.id,
          wm.email,
          wm.name,
          wm.avatar_url,
          wm.source,
          wm.created_at,
          wm.last_seen_at,
          (select count(*) from waitlist_entries we where we.workspace_member_id = wm.id)::int as waitlist_entries,
          (select count(*) from feedback_items fi where fi.author_member_id = wm.id)::int as feedback_count,
          (select we.status from waitlist_entries we where we.workspace_member_id = wm.id order by we.created_at desc limit 1) as latest_waitlist_status
        from workspace_members wm
        where wm.workspace_id = ${team.projectId}
          and wm.deleted_at is null
          and (${q} = '' or lower(wm.email) like ${pattern} or lower(coalesce(wm.name, '')) like ${pattern})
          ${cursor ? sql`and (wm.created_at, wm.id) < (${cursor.createdAt}, ${cursor.id})` : sql``}
        order by wm.created_at desc, wm.id desc
        limit ${limit + 1}
      `);
      const hasMore = result.rows.length > limit;
      const rows = hasMore ? result.rows.slice(0, limit) : result.rows;
      const last = rows[rows.length - 1];
      return res.json({
        members: rows.map((row) => ({
          id: row.id,
          email: row.email,
          name: row.name,
          avatarUrl: row.avatar_url,
          source: row.source,
          createdAt: row.created_at,
          lastSeenAt: row.last_seen_at,
          waitlistEntries: Number(row.waitlist_entries),
          feedbackCount: Number(row.feedback_count),
          waitlistStatus: row.latest_waitlist_status,
        })),
        nextCursor: hasMore && last ? encodeTimestampCursor(last.created_at, last.id) : null,
      });
    } catch (error) {
      console.error("[feedback-v2] members load failed:", error);
      return res.status(500).json({ message: "Failed to load members" });
    }
  });

  app.get("/api/workspaces/:projectId/members/:id", requireAuth, async (req, res, next) => {
    // `export.csv` is a sibling route; skip the id handler so the CSV download
    // is not parsed as a UUID.
    if (req.params.id === "export.csv") return next();
    try {
      const team = await requireTeamProject(req, res);
      if (!team) return;
      await ensureWorkspaceMembersBackfilled(team.projectId);
      const [member] = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.id, String(req.params.id)),
            eq(workspaceMembers.workspaceId, team.projectId),
            isNull(workspaceMembers.deletedAt),
          ),
        )
        .limit(1);
      if (!member) return res.status(404).json({ message: "Member not found" });
      const [entries, feedback, emails] = await Promise.all([
        db.select().from(waitlistEntries).where(eq(waitlistEntries.workspaceMemberId, member.id)),
        db
          .select()
          .from(feedbackItems)
          .where(eq(feedbackItems.authorMemberId, member.id))
          .orderBy(desc(feedbackItems.createdAt))
          .limit(100),
        db
          .select()
          .from(emailDeliveries)
          .where(eq(emailDeliveries.memberId, member.id))
          .orderBy(desc(emailDeliveries.createdAt))
          .limit(50),
      ]);
      return res.json({
        member: {
          id: member.id,
          email: member.email,
          name: member.name,
          avatarUrl: member.avatarUrl,
          source: member.source,
          emailHealth: member.emailHealth,
          notifyStatusChanges: member.notifyStatusChanges,
          notifyReleases: member.notifyReleases,
          emailOptedOutAt: member.emailOptedOutAt,
          firstSeenAt: member.firstSeenAt,
          lastSeenAt: member.lastSeenAt,
        },
        waitlistEntries: entries,
        feedback,
        emails,
      });
    } catch (error) {
      console.error("[feedback-v2] member detail failed:", error);
      return res.status(500).json({ message: "Failed to load member" });
    }
  });

  app.patch(
    "/api/workspaces/:projectId/members/:id",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const team = await requireTeamProject(req, res, true);
        if (!team) return;
        const parsed = z
          .object({
            notifyStatusChanges: z.boolean().optional(),
            notifyReleases: z.boolean().optional(),
            emailOptedOut: z.boolean().optional(),
          })
          .safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
        const patch: Partial<WorkspaceMember> = { updatedAt: new Date() };
        if (parsed.data.notifyStatusChanges !== undefined) {
          patch.notifyStatusChanges = parsed.data.notifyStatusChanges;
        }
        if (parsed.data.notifyReleases !== undefined) {
          patch.notifyReleases = parsed.data.notifyReleases;
        }
        if (parsed.data.emailOptedOut !== undefined) {
          patch.emailOptedOutAt = parsed.data.emailOptedOut ? new Date() : null;
        }
        await db
          .update(workspaceMembers)
          .set(patch)
          .where(
            and(
              eq(workspaceMembers.id, String(req.params.id)),
              eq(workspaceMembers.workspaceId, team.projectId),
            ),
          );
        return res.json({ ok: true });
      } catch (error) {
        console.error("[feedback-v2] member update failed:", error);
        return res.status(500).json({ message: "Failed to update member" });
      }
    },
  );

  app.get("/api/workspaces/:projectId/members/export.csv", requireAuth, async (req, res) => {
    try {
      const team = await requireTeamProject(req, res);
      if (!team) return;
      await ensureWorkspaceMembersBackfilled(team.projectId);
      const result = await db.execute<{
        email: string;
        name: string | null;
        source: string;
        created_at: Date;
        last_seen_at: Date | null;
        waitlist_entries: number;
        feedback_count: number;
      }>(sql`
        select
          wm.email,
          wm.name,
          wm.source,
          wm.created_at,
          wm.last_seen_at,
          (select count(*) from waitlist_entries we where we.workspace_member_id = wm.id)::int as waitlist_entries,
          (select count(*) from feedback_items fi where fi.author_member_id = wm.id)::int as feedback_count
        from workspace_members wm
        where wm.workspace_id = ${team.projectId} and wm.deleted_at is null
        order by wm.created_at desc
      `);
      const lines = [
        "Email,Name,Source,Joined,Last seen,Waitlist entries,Feedback items",
        ...result.rows.map((row) =>
          [
            row.email,
            row.name ?? "",
            row.source,
            row.created_at?.toISOString?.() ?? String(row.created_at ?? ""),
            row.last_seen_at?.toISOString?.() ?? "",
            row.waitlist_entries,
            row.feedback_count,
          ]
            .map((value) => `"${String(value).replace(/"/g, '""')}"`)
            .join(","),
        ),
      ];
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="members.csv"');
      return res.send(`\uFEFF${lines.join("\n")}`);
    } catch (error) {
      console.error("[feedback-v2] member export failed:", error);
      return res.status(500).json({ message: "Failed to export members" });
    }
  });
}
