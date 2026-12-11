/**
 * Community API client.
 *
 * The community editor draft and the published page both live in the database
 * now; this module is the single place that talks to /api/communities/*.
 * The old localStorage store only survives as a one-time migration helper
 * (see `community-store.ts`).
 */

import {
  defaultCommunityConfig,
  normalizeCommunityConfig,
  slugifyCommunityName,
  type CommunityConfig,
  type CommunityVisibility,
} from "@shared/community";
import {
  COMMUNITY_POST_STATUSES,
  type CommunityPostStatus,
} from "@shared/schema";
import {
  ROADMAP_STAGES,
  type ChangelogEntry,
  type RoadmapItem,
  type RoadmapStage,
} from "@/lib/community-insights-store";
import type { CommunityAttachment } from "@shared/community-posts";
import { fetchWithTimeout } from "@/lib/http";

export type CommunityDto = {
  id: string;
  name: string;
  slug: string;
  status: "draft" | "published";
  config: CommunityConfig;
  /** ISO timestamps of owner-initiated URL changes. */
  slugChanges: string[];
  publishedAt: string | null;
  launchedAt: string | null;
  updatedAt: string;
};

/** The editor's working shape, same fields it always had, minus server ids. */
export type CommunityDraft = {
  name: string;
  slug: string;
  slugChanges: string[];
  status: "draft" | "published";
  publishedAt: string | null;
  launchedAt: string | null;
  config: CommunityConfig;
};

export type CommunityWaitlistLink = {
  id: string;
  name: string;
  slug: string;
  linked: boolean;
};

export type CommunityMemberStats = {
  memberCount: number;
  pendingCount: number;
  /** Confirmed referrals across every waitlist linked to the community. */
  referrals: number;
};

export type CommunityOverview = {
  community: CommunityDto | null;
  waitlists: CommunityWaitlistLink[];
  stats: CommunityMemberStats;
};

export type PublicCommunityMember = {
  /** Account key shared with feed post authors, when one exists. */
  id?: string | null;
  name: string | null;
  /** Used to derive initials when the member has no display name. */
  initialsSource: string;
  joinedAt: string | null;
  avatarUrl?: string | null;
  /** Confirmed referrals, shown on the member profile. */
  referrals?: number;
  /** Confirmed before the workspace went live, wears the founding badge. */
  founding?: boolean;
};

export type CommunityAnnouncementDto = {
  id: string;
  title: string;
  linkLabel: string | null;
  linkUrl: string | null;
  titleColor: string | null;
  linkColor: string | null;
  publishedAt: string;
};

export type PublicCommunityData = {
  community: CommunityDto;
  stats: CommunityMemberStats;
  /** Who can read the board right now (Collect public is waitlist-only). */
  audience?: "closed" | "private" | "waitlist" | "public";
  /** Paid plans remove the Rocko badge from the board. */
  hideBranding: boolean;
  members: PublicCommunityMember[];
  changelog: ChangelogEntry[];
  roadmap: RoadmapItem[];
  posts: CommunityPostDto[];
  announcements: CommunityAnnouncementDto[];
  changelogTagColors: Record<string, string>;
};

export type CommunityInsights = {
  changelog: ChangelogEntry[];
  roadmap: RoadmapItem[];
  tagColors: Record<string, string>;
};

/** A stored community feed post (the feedback board's owner view). */
export type CommunityPostDto = {
  id: string;
  title: string;
  body: string;
  tag: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  /** Public account key for the author, used to open their member profile. */
  authorId?: string | null;
  /** Posted with the identity picker on "Anonymous"; the server masks the name. */
  anonymous?: boolean;
  pinned?: boolean;
  attachments?: CommunityAttachment[];
  votes: number;
  /** All comments and replies on the post. */
  comments: number;
  /** Hidden from every feed until this moment; null/absent publishes immediately. */
  scheduledAt?: string | null;
  createdAt: string;
};

export type CommunityCommentDto = {
  id: string;
  parentId: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  authorId: string | null;
  anonymous: boolean;
  body: string;
  attachments: CommunityAttachment[];
  createdAt: string;
};

export type CommunityFeedbackKind = "feedback" | "bug" | "feature_request";

export type CommunityFeedbackItem = {
  id: string;
  kind: CommunityFeedbackKind;
  title: string;
  body: string;
  authorName: string;
  /** Source post author's picture; null for owner-added items and anonymous posts. */
  authorAvatarUrl: string | null;
  status: CommunityPostStatus;
  votes: number;
  /** Comments on the source feed post; 0 for manual items. */
  comments: number;
  /** "auto" for classifier-derived items, "manual" for owner-added ones. */
  origin: "auto" | "manual";
  /** The feed post this item was derived from; null for manual items. */
  sourcePostId: string | null;
  sourcePostTitle: string | null;
  /** Waitlist subscriber behind the source post's author, when resolvable. */
  sourceSubscriberId: string | null;
  /** The waitlist the source subscriber belongs to. */
  sourceWaitlistId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CommunityFeedbackInput = {
  title: string;
  body?: string;
  authorName?: string;
  kind?: CommunityFeedbackKind;
  status?: CommunityPostStatus;
  votes?: number;
};

export type ChangelogEntryInput = Omit<ChangelogEntry, "id">;
export type RoadmapItemInput = Omit<RoadmapItem, "id"> & { position?: number };

function normalizeChangelogEntry(raw: unknown): ChangelogEntry {
  const row = (raw ?? {}) as Partial<ChangelogEntry>;
  const tag = typeof row.tag === "string" && row.tag.trim() ? row.tag.trim().slice(0, 24) : "New";
  const scheduledAt =
    typeof row.scheduledAt === "string" && Number.isFinite(Date.parse(row.scheduledAt))
      ? row.scheduledAt
      : null;
  return {
    id: String(row.id ?? ""),
    date: String(row.date ?? ""),
    scheduledAt,
    tag,
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    points: Array.isArray(row.points) ? row.points.filter((point) => typeof point === "string") : [],
    published: row.published !== false,
  };
}

function normalizeRoadmapItem(raw: unknown): RoadmapItem {
  const row = (raw ?? {}) as Partial<RoadmapItem>;
  const stage: RoadmapStage = (ROADMAP_STAGES as readonly string[]).includes(String(row.stage))
    ? (row.stage as RoadmapStage)
    : "planned";
  return {
    id: String(row.id ?? ""),
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    tag: String(row.tag ?? "General"),
    stage,
  };
}

function normalizeFeedbackStatus(value: unknown): CommunityPostStatus {
  const status = String(value);
  // "new" was renamed to "pending", keep old cached payloads readable.
  if (status === "new") return "pending";
  return (COMMUNITY_POST_STATUSES as readonly string[]).includes(status)
    ? (status as CommunityPostStatus)
    : "pending";
}

export function normalizeCommunityPost(raw: unknown): CommunityPostDto {
  const row = (raw ?? {}) as Partial<CommunityPostDto>;
  const votes = Number(row.votes);
  return {
    id: String(row.id ?? ""),
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    tag: String(row.tag ?? "Feedback"),
    authorName: String(row.authorName ?? "You"),
    authorAvatarUrl: row.authorAvatarUrl ?? null,
    authorId: typeof row.authorId === "string" && row.authorId.trim() ? row.authorId : null,
    anonymous: row.anonymous === true,
    pinned: row.pinned === true,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    votes: Number.isFinite(votes) ? Math.max(0, Math.trunc(votes)) : 0,
    comments: Number.isFinite(Number(row.comments))
      ? Math.max(0, Math.trunc(Number(row.comments)))
      : 0,
    createdAt: String(row.createdAt ?? new Date().toISOString()),
  };
}

function normalizeCommunityComment(raw: unknown): CommunityCommentDto {
  const row = (raw ?? {}) as Partial<CommunityCommentDto>;
  return {
    id: String(row.id ?? ""),
    parentId: typeof row.parentId === "string" && row.parentId.trim() ? row.parentId : null,
    authorName: String(row.authorName ?? "Member"),
    authorAvatarUrl:
      typeof row.authorAvatarUrl === "string" && row.authorAvatarUrl.trim()
        ? row.authorAvatarUrl
        : null,
    authorId: typeof row.authorId === "string" && row.authorId.trim() ? row.authorId : null,
    anonymous: row.anonymous === true,
    body: String(row.body ?? ""),
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    createdAt: String(row.createdAt ?? new Date().toISOString()),
  };
}

function normalizeFeedbackKind(value: unknown): CommunityFeedbackKind {
  return value === "bug" || value === "feature_request" ? value : "feedback";
}

function normalizeFeedbackItem(raw: unknown): CommunityFeedbackItem {
  const row = (raw ?? {}) as Partial<CommunityFeedbackItem>;
  const votes = Number(row.votes);
  const comments = Number(row.comments);
  return {
    id: String(row.id ?? ""),
    kind: normalizeFeedbackKind(row.kind),
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    authorName: String(row.authorName ?? ""),
    authorAvatarUrl:
      typeof row.authorAvatarUrl === "string" && row.authorAvatarUrl.trim()
        ? row.authorAvatarUrl
        : null,
    status: normalizeFeedbackStatus(row.status),
    votes: Number.isFinite(votes) ? Math.max(0, Math.trunc(votes)) : 0,
    comments: Number.isFinite(comments) ? Math.max(0, Math.trunc(comments)) : 0,
    origin: row.origin === "auto" ? "auto" : "manual",
    sourcePostId: row.sourcePostId ? String(row.sourcePostId) : null,
    sourcePostTitle: row.sourcePostTitle ? String(row.sourcePostTitle) : null,
    sourceSubscriberId: row.sourceSubscriberId ? String(row.sourceSubscriberId) : null,
    sourceWaitlistId: row.sourceWaitlistId ? String(row.sourceWaitlistId) : null,
    createdAt: String(row.createdAt ?? new Date().toISOString()),
    updatedAt: String(row.updatedAt ?? new Date().toISOString()),
  };
}

export function createCommunityDraft(
  projectName?: string | null,
  brandColor?: string | null,
): CommunityDraft {
  const name = projectName ? `${projectName}'s Board` : "Your board";
  const config = defaultCommunityConfig(name);
  config.visibility = "public";
  if (brandColor) config.accent = brandColor;
  return {
    name,
    slug: slugifyCommunityName(projectName ? `${projectName} Board` : name),
    slugChanges: [],
    status: "draft",
    publishedAt: null,
    launchedAt: null,
    config,
  };
}

export function toCommunityDraft(dto: CommunityDto): CommunityDraft {
  return {
    name: dto.name,
    slug: dto.slug,
    slugChanges: Array.isArray(dto.slugChanges) ? dto.slugChanges : [],
    status: dto.status,
    publishedAt: dto.publishedAt,
    launchedAt: dto.launchedAt,
    config: normalizeCommunityConfig(dto.config, dto.name),
  };
}

function normalizeDto(raw: unknown): CommunityDto {
  const source = (raw ?? {}) as Partial<CommunityDto>;
  const name = String(source.name ?? "Your community");
  return {
    id: String(source.id ?? ""),
    name,
    slug: String(source.slug ?? slugifyCommunityName(name)),
    status: source.status === "published" ? "published" : "draft",
    config: normalizeCommunityConfig(source.config, name),
    slugChanges: Array.isArray(source.slugChanges) ? source.slugChanges.filter((v) => typeof v === "string") : [],
    publishedAt: source.publishedAt ?? null,
    launchedAt: source.launchedAt ?? null,
    updatedAt: String(source.updatedAt ?? ""),
  };
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetchWithTimeout(url, {
    credentials: "include",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) {
    throw new Error(data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchMyCommunity(projectId: string): Promise<CommunityDto | null> {
  const data = await request<{ community: unknown }>(
    `/api/communities/mine?projectId=${encodeURIComponent(projectId)}`,
  );
  return data.community ? normalizeDto(data.community) : null;
}

function normalizeWaitlistLinks(raw: unknown): CommunityWaitlistLink[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const row = (item ?? {}) as Partial<CommunityWaitlistLink>;
    return {
      id: String(row.id ?? ""),
      name: String(row.name ?? "Untitled"),
      slug: String(row.slug ?? ""),
      linked: row.linked === true,
    };
  });
}

function normalizeStats(raw: unknown): CommunityMemberStats {
  const row = (raw ?? {}) as Partial<CommunityMemberStats>;
  return {
    memberCount: Number(row.memberCount ?? 0),
    pendingCount: Number(row.pendingCount ?? 0),
    referrals: Number(row.referrals ?? 0),
  };
}

/** Editor load: community + which waitlists feed it + real member counts. */
export async function fetchMyCommunityOverview(projectId: string): Promise<CommunityOverview> {
  const data = await request<{ community: unknown; waitlists: unknown; stats: unknown }>(
    `/api/communities/mine?projectId=${encodeURIComponent(projectId)}`,
  );
  return {
    community: data.community ? normalizeDto(data.community) : null,
    waitlists: normalizeWaitlistLinks(data.waitlists),
    stats: normalizeStats(data.stats),
  };
}

export async function saveCommunityWaitlists(
  projectId: string,
  waitlistIds: string[],
): Promise<{ waitlists: CommunityWaitlistLink[]; stats: CommunityMemberStats }> {
  const data = await request<{ waitlists: unknown; stats: unknown }>(
    "/api/communities/mine/waitlists",
    {
      method: "PUT",
      body: JSON.stringify({ projectId, waitlistIds }),
    },
  );
  return {
    waitlists: normalizeWaitlistLinks(data.waitlists),
    stats: normalizeStats(data.stats),
  };
}

/** Thrown when a published community is private and the visitor isn't a member. */
export class CommunityAccessError extends Error {
  constructor() {
    super("members-only");
    this.name = "CommunityAccessError";
  }
}

/** Thrown when a signed-in applicant is still waiting for approval or launch. */
export class CommunityPendingError extends Error {
  constructor() {
    super("membership-pending");
    this.name = "CommunityPendingError";
  }
}

/** Public page load: published config + real member wall. */
export async function fetchPublishedCommunityData(
  workspaceSlug: string,
  slug: string,
): Promise<PublicCommunityData | null> {
  const res = await fetch(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/communities/${encodeURIComponent(slug)}`,
    {
      credentials: "include",
      cache: "no-store",
    },
  );
  if (res.status === 404) throw new Error("not-found");
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { code?: string } | null;
    if (body?.code === "membership-pending") throw new CommunityPendingError();
    throw new CommunityAccessError();
  }
  if (!res.ok) throw new Error("Failed to load community");
  return normalizePublishedCommunityData(await res.json());
}

/**
 * Effective sign-in for this browser session. Member accounts are scoped to
 * one community; Rocko users count on public boards and, on private boards,
 * when they have project access.
 */
export type CommunityBoardAccess = {
  signedIn: boolean;
  member: boolean;
  canView: boolean;
  /** Workspace team writer: may publish before launch and with member posting off. */
  canWrite: boolean;
  /** Workspace role for the signed-in product user; null for members/guests. */
  role?: string | null;
  communityId: string;
};

export async function fetchCommunityPostComments(
  slug: string,
  postId: string,
): Promise<CommunityCommentDto[]> {
  const res = await fetch(
    `/api/communities/${encodeURIComponent(slug)}/posts/${encodeURIComponent(postId)}/comments`,
    { credentials: "include", cache: "no-store" },
  );
  if (!res.ok) throw new Error("Failed to load comments");
  const data = (await res.json()) as { comments?: unknown };
  return Array.isArray(data.comments)
    ? data.comments.map(normalizeCommunityComment).filter((comment) => comment.id)
    : [];
}

export async function createCommunityPostComment(
  slug: string,
  postId: string,
  input: { body: string; parentId?: string | null },
): Promise<CommunityCommentDto> {
  const res = await fetch(
    `/api/communities/${encodeURIComponent(slug)}/posts/${encodeURIComponent(postId)}/comments`,
    {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  const data = (await res.json().catch(() => null)) as
    | { comment?: unknown; message?: string }
    | null;
  if (!res.ok || !data?.comment) {
    throw new Error(data?.message || "Failed to save comment");
  }
  return normalizeCommunityComment(data.comment);
}

export async function fetchMyCommunityVotes(slug: string): Promise<string[]> {
  const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/my-votes`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => null)) as { postIds?: unknown } | null;
  return Array.isArray(data?.postIds)
    ? data.postIds.filter((id): id is string => typeof id === "string")
    : [];
}

export async function setCommunityPostVote(
  slug: string,
  postId: string,
  voted: boolean,
): Promise<{ votes: number; voted: boolean }> {
  const res = await fetch(
    `/api/communities/${encodeURIComponent(slug)}/posts/${encodeURIComponent(postId)}/vote`,
    {
      method: voted ? "POST" : "DELETE",
      credentials: "include",
    },
  );
  const data = (await res.json().catch(() => null)) as
    | { votes?: number; voted?: boolean; message?: string }
    | null;
  if (!res.ok) throw new Error(data?.message || "Failed to save your vote");
  return { votes: Number(data?.votes ?? 0), voted: Boolean(data?.voted ?? voted) };
}

export async function fetchCommunityBoardAccess(slug: string): Promise<CommunityBoardAccess> {
  const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/access`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error("Failed to load board access");
  return (await res.json()) as CommunityBoardAccess;
}

function normalizePublicMember(raw: unknown): PublicCommunityMember {
  const row = (raw ?? {}) as Partial<PublicCommunityMember>;
  return {
    id: typeof row.id === "string" && row.id.trim() ? row.id : null,
    name: row.name ?? null,
    initialsSource: String(row.initialsSource ?? row.name ?? "?"),
    joinedAt: row.joinedAt ?? null,
    avatarUrl: row.avatarUrl ?? null,
    referrals: Math.max(0, Number(row.referrals ?? 0) || 0),
    founding: Boolean(row.founding),
  };
}

/**
 * Normalises a raw public community payload. Shared with the custom-domain
 * resolver so a tenant page can render the payload it already fetched instead
 * of paying a second round trip.
 */
export function normalizePublishedCommunityData(data: unknown): PublicCommunityData | null {
  if (!data || typeof data !== "object") return null;
  const source = data as {
    community: unknown;
    stats: unknown;
    members: unknown;
    changelog?: unknown;
    roadmap?: unknown;
    posts?: unknown;
    announcements?: unknown;
    changelogTagColors?: unknown;
    audience?: unknown;
    hideBranding?: unknown;
  };
  if (!source.community) return null;
  const audience =
    source.audience === "closed" ||
    source.audience === "private" ||
    source.audience === "waitlist" ||
    source.audience === "public"
      ? source.audience
      : undefined;
  const members = Array.isArray(source.members) ? source.members.map(normalizePublicMember) : [];
  const changelog = Array.isArray(source.changelog)
    ? source.changelog.map(normalizeChangelogEntry).filter((entry) => entry.id)
    : [];
  const roadmap = Array.isArray(source.roadmap)
    ? source.roadmap.map(normalizeRoadmapItem).filter((item) => item.id)
    : [];
  const posts = Array.isArray(source.posts)
    ? source.posts.map(normalizeCommunityPost).filter((post) => post.id)
    : [];
  const announcements = Array.isArray(source.announcements)
    ? source.announcements
        .map((item) => {
          const row = (item ?? {}) as Partial<CommunityAnnouncementDto>;
          if (!row.id || !row.title) return null;
          const hex = (value: unknown) =>
            typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
              ? value.toLowerCase()
              : null;
          return {
            id: String(row.id),
            title: String(row.title),
            linkLabel: row.linkLabel ? String(row.linkLabel) : null,
            linkUrl: row.linkUrl ? String(row.linkUrl) : null,
            titleColor: hex(row.titleColor),
            linkColor: hex(row.linkColor),
            publishedAt: String(row.publishedAt ?? ""),
          } satisfies CommunityAnnouncementDto;
        })
        .filter((item): item is CommunityAnnouncementDto => item !== null)
    : [];
  return {
    community: normalizeDto(source.community),
    stats: normalizeStats(source.stats),
    audience,
    hideBranding: source.hideBranding === true,
    members,
    changelog,
    roadmap,
    posts,
    announcements,
    changelogTagColors: normalizeTagColors(source.changelogTagColors),
  };
}

function normalizeTagColors(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const colors: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) colors[key] = value;
  }
  return colors;
}

/** Owner: changelog + roadmap + tag colours. */
export async function fetchCommunityInsights(projectId: string): Promise<CommunityInsights> {
  const data = await request<{ changelog: unknown; roadmap: unknown; tagColors: unknown }>(
    `/api/communities/mine/insights?projectId=${encodeURIComponent(projectId)}`,
  );
  return {
    changelog: Array.isArray(data.changelog)
      ? data.changelog.map(normalizeChangelogEntry).filter((entry) => entry.id)
      : [],
    roadmap: Array.isArray(data.roadmap)
      ? data.roadmap.map(normalizeRoadmapItem).filter((item) => item.id)
      : [],
    tagColors: normalizeTagColors(data.tagColors),
  };
}

/** Renames/recolours a changelog tag across every entry that uses it. */
export async function saveChangelogTag(
  projectId: string,
  input: { tag: string; name?: string; color?: string },
): Promise<Record<string, string>> {
  const data = await request<{ tagColors: unknown }>("/api/communities/mine/changelog-tags", {
    method: "PUT",
    body: JSON.stringify({ projectId, ...input }),
  });
  return normalizeTagColors(data.tagColors);
}

/** Deletes a changelog tag; entries using it fall back to "New". */
export async function deleteChangelogTag(
  projectId: string,
  tag: string,
): Promise<Record<string, string>> {
  const data = await request<{ tagColors: unknown }>(
    `/api/communities/mine/changelog-tags/${encodeURIComponent(tag)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
  return normalizeTagColors(data.tagColors);
}

/** Public/private switch for the board's changelog surface. */
export async function saveChangelogSettings(
  projectId: string,
  isPublic: boolean,
): Promise<boolean> {
  const data = await request<{ isPublic: unknown }>("/api/communities/mine/changelog-settings", {
    method: "PUT",
    body: JSON.stringify({ projectId, isPublic }),
  });
  return data.isPublic === true;
}

export async function createChangelogEntry(
  projectId: string,
  input: ChangelogEntryInput,
): Promise<ChangelogEntry> {
  const data = await request<{ entry: unknown }>("/api/communities/mine/changelog", {
    method: "POST",
    body: JSON.stringify({ projectId, ...input }),
  });
  return normalizeChangelogEntry(data.entry);
}

export async function updateChangelogEntry(
  projectId: string,
  id: string,
  input: ChangelogEntryInput,
): Promise<ChangelogEntry> {
  const data = await request<{ entry: unknown }>(
    `/api/communities/mine/changelog/${encodeURIComponent(id)}`,
    { method: "PUT", body: JSON.stringify({ projectId, ...input }) },
  );
  return normalizeChangelogEntry(data.entry);
}

export async function deleteChangelogEntry(projectId: string, id: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/communities/mine/changelog/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

export async function createRoadmapItem(
  projectId: string,
  input: RoadmapItemInput,
): Promise<RoadmapItem> {
  const data = await request<{ item: unknown }>("/api/communities/mine/roadmap", {
    method: "POST",
    body: JSON.stringify({ projectId, ...input }),
  });
  return normalizeRoadmapItem(data.item);
}

export async function updateRoadmapItem(
  projectId: string,
  id: string,
  input: RoadmapItemInput,
): Promise<RoadmapItem> {
  const data = await request<{ item: unknown }>(
    `/api/communities/mine/roadmap/${encodeURIComponent(id)}`,
    { method: "PUT", body: JSON.stringify({ projectId, ...input }) },
  );
  return normalizeRoadmapItem(data.item);
}

export async function deleteRoadmapItem(projectId: string, id: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/communities/mine/roadmap/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

export async function saveMyCommunity(params: {
  projectId: string;
  name: string;
  slug: string;
  config: CommunityConfig;
}): Promise<CommunityDto> {
  const data = await request<{ community: unknown }>("/api/communities/mine", {
    method: "PUT",
    body: JSON.stringify({
      projectId: params.projectId,
      name: params.name,
      slug: params.slug,
      config: params.config,
    }),
  });
  return normalizeDto(data.community);
}

export async function publishMyCommunity(projectId: string): Promise<CommunityDto> {
  const data = await request<{ community: unknown }>("/api/communities/mine/publish", {
    method: "POST",
    body: JSON.stringify({ projectId }),
  });
  return normalizeDto(data.community);
}

export async function launchMyCommunity(
  projectId: string,
  visibility?: CommunityVisibility,
): Promise<{
  launchedAt: string;
  admitted: number;
  alreadyLaunched: boolean;
  config: CommunityConfig | null;
}> {
  const data = await request<{
    launchedAt?: string;
    admitted?: number;
    alreadyLaunched?: boolean;
    config?: unknown;
  }>("/api/communities/mine/launch", {
    method: "POST",
    body: JSON.stringify({ projectId, ...(visibility ? { visibility } : {}) }),
  });
  return {
    launchedAt: String(data.launchedAt ?? new Date().toISOString()),
    admitted: Number(data.admitted ?? 0),
    alreadyLaunched: data.alreadyLaunched === true,
    config: data.config ? normalizeCommunityConfig(data.config) : null,
  };
}

export async function resetMyCommunity(projectId: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/communities/mine?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

export async function fetchPublishedCommunity(slug: string): Promise<CommunityDto | null> {
  const res = await fetch(`/api/communities/${encodeURIComponent(slug)}`, {
    credentials: "include",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to load community");
  const data = (await res.json()) as { community: unknown };
  return data.community ? normalizeDto(data.community) : null;
}

/* ── Feedback board (community feed posts) ────────────────────────── */

export async function fetchCommunityFeedback(projectId: string): Promise<CommunityFeedbackItem[]> {
  const data = await request<{ items: unknown }>(
    `/api/communities/mine/feedback?projectId=${encodeURIComponent(projectId)}`,
  );
  return Array.isArray(data.items)
    ? data.items.map(normalizeFeedbackItem).filter((item) => item.id)
    : [];
}

export async function createCommunityFeedback(
  projectId: string,
  input: CommunityFeedbackInput,
): Promise<CommunityFeedbackItem> {
  const data = await request<{ item: unknown }>("/api/communities/mine/feedback", {
    method: "POST",
    body: JSON.stringify({ projectId, ...input }),
  });
  return normalizeFeedbackItem(data.item);
}

export async function updateCommunityFeedback(
  projectId: string,
  id: string,
  input: CommunityFeedbackInput,
): Promise<CommunityFeedbackItem> {
  const data = await request<{ item: unknown }>(
    `/api/communities/mine/feedback/${encodeURIComponent(id)}`,
    { method: "PUT", body: JSON.stringify({ projectId, ...input }) },
  );
  return normalizeFeedbackItem(data.item);
}

export async function deleteCommunityFeedback(projectId: string, id: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/communities/mine/feedback/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

/* ── Public board feed (member posts) ────────────────────────────── */

/** Feed post ids authored by this member, so the board can lock their upvote. */
export async function fetchMyCommunityPostIds(slug: string): Promise<string[]> {
  const data = await request<{ postIds: string[] }>(
    `/api/communities/${encodeURIComponent(slug)}/my-posts`,
  );
  return Array.isArray(data.postIds) ? data.postIds : [];
}

/** Publish a post to the public board feed. Signed-in members only. */
export async function createCommunityFeedPost(
  slug: string,
  input: {
    title: string;
    body: string;
    tag: string;
    anonymous: boolean;
    attachments?: CommunityAttachment[];
    /** ISO timestamp to hold the post back until; null/omitted publishes now. */
    scheduledAt?: string | null;
  },
): Promise<CommunityPostDto> {
  const data = await request<{ post: CommunityPostDto }>(
    `/api/communities/${encodeURIComponent(slug)}/posts`,
    {
      method: "POST",
      body: JSON.stringify({ ...input, attachments: input.attachments ?? [] }),
    },
  );
  return data.post;
}

/**
 * Upload files for a board feed post. Returns durable `/api/objects/...`
 * URLs, do not send `blob:` object URLs to the server, they are only valid
 * for the current tab.
 */
export async function uploadCommunityFeedAttachments(
  slug: string,
  files: File[],
): Promise<CommunityAttachment[]> {
  const body = new FormData();
  for (const file of files) body.append("files", file);

  const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/attachments`, {
    method: "POST",
    credentials: "include",
    body,
  });
  const data = (await res.json().catch(() => null)) as {
    attachments?: CommunityAttachment[];
    message?: string;
  } | null;
  if (!res.ok) throw new Error(data?.message || `Upload failed (${res.status})`);
  return data?.attachments ?? [];
}
