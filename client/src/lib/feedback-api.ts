export type FeedbackStatus =
  | "under_review"
  | "planned"
  | "in_progress"
  | "shipped"
  | "closed";

export type FeedbackKind = "idea" | "bug" | "question";

export type FeedbackAuthor = {
  name: string;
  avatarUrl: string | null;
  initials: string;
  email?: string;
};

export type FeedbackTopic = {
  id: string;
  name: string;
  slug: string;
  color: string | null;
};

export type FeedbackItem = {
  id: string;
  kind: FeedbackKind;
  title: string;
  body: string;
  status: FeedbackStatus;
  visibility: "public" | "internal";
  pinned: boolean;
  anonymous: boolean;
  votesCount: number;
  commentsCount: number;
  createdAt: string;
  updatedAt: string;
  scheduledAt: string | null;
  hidden: boolean;
  author: FeedbackAuthor;
  topic: FeedbackTopic | null;
  viewerVoted: boolean;
  viewerFollowing: boolean;
  releaseId: string | null;
};

export type FeedbackStats = {
  total: number;
  fromMembers: number;
  under_review: number;
  planned: number;
  in_progress: number;
  shipped: number;
  closed: number;
};

export type PublicFeedbackPayload = {
  workspace: {
    slug: string;
    name: string;
    logoUrl: string | null;
    brandColor: string;
    hideBranding: boolean;
    visibility: "public" | "private";
    communitySlug: string | null;
  };
  viewer: { signedIn: boolean; isTeam: boolean; memberId: string | null };
  topics: FeedbackTopic[];
  items: FeedbackItem[];
  nextCursor: string | null;
  stats: FeedbackStats;
  releases: ReleaseSummary[];
};

export type ReleaseSummary = {
  id: string;
  title: string;
  body: string;
  date: string;
  tags: string[];
  points: string[];
  publishedAt: string | null;
  feedback: Array<{ id: string; title: string; status: string }>;
};

export type OwnerRelease = ReleaseSummary & {
  published: boolean;
  scheduledAt: string | null;
};

export type FeedbackComment = {
  id: string;
  body: string;
  parentId: string | null;
  createdAt: string;
  author: FeedbackAuthor;
  internal?: boolean;
};

export type WorkspaceMemberRow = {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  source: string;
  createdAt: string;
  lastSeenAt: string | null;
  waitlistEntries: number;
  feedbackCount: number;
  waitlistStatus: string | null;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(body?.message ?? "Request failed") as Error & {
      status?: number;
      code?: string;
      data?: Record<string, unknown>;
    };
    error.status = res.status;
    error.code = body?.code;
    error.data = body;
    throw error;
  }
  return body as T;
}

export function fetchPublicFeedback(
  workspaceSlug: string,
  params: {
    status?: string;
    kind?: string;
    topic?: string;
    q?: string;
    sort?: string;
    limit?: number;
    cursor?: string;
  } = {},
): Promise<PublicFeedbackPayload> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return request(`/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/feedback${suffix}`);
}

export function submitFeedback(
  workspaceSlug: string,
  input: {
    title: string;
    body: string;
    kind: FeedbackKind;
    anonymous?: boolean;
    topicId?: string | null;
  },
): Promise<{ item: FeedbackItem }> {
  return request(`/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/feedback`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function voteFeedback(
  workspaceSlug: string,
  id: string,
): Promise<{ voted: boolean; votesCount: number }> {
  return request(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/feedback/${encodeURIComponent(id)}/vote`,
    { method: "POST" },
  );
}

export function followFeedback(
  workspaceSlug: string,
  id: string,
): Promise<{ following: boolean }> {
  return request(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/feedback/${encodeURIComponent(id)}/follow`,
    { method: "POST" },
  );
}

export function fetchFeedbackComments(
  workspaceSlug: string,
  id: string,
  params: { limit?: number; cursor?: string } = {},
): Promise<{ comments: FeedbackComment[]; nextCursor: string | null }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return request(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/feedback/${encodeURIComponent(id)}/comments${suffix}`,
  );
}

export function addFeedbackComment(
  workspaceSlug: string,
  id: string,
  input: { body: string; parentId?: string | null; anonymous?: boolean },
): Promise<{ id: string; commentsCount: number }> {
  return request(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/feedback/${encodeURIComponent(id)}/comments`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function fetchPublicRoadmap(workspaceSlug: string): Promise<{
  workspace: PublicFeedbackPayload["workspace"];
  items: FeedbackItem[];
}> {
  return request(`/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/roadmap`);
}

export function fetchPublicReleases(workspaceSlug: string): Promise<{
  workspace: PublicFeedbackPayload["workspace"];
  releases: ReleaseSummary[];
}> {
  return request(`/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/releases`);
}

/** Server-side page cap for the owner feedback list. */
export const FEEDBACK_MAX_LIMIT = 100;

export function fetchOwnerFeedback(
  projectId: string,
  params: Record<string, string | number | undefined> = {},
): Promise<{ items: FeedbackItem[]; nextCursor: string | null; topics: FeedbackTopic[]; stats: FeedbackStats }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/feedback${suffix}`);
}

export function patchFeedback(
  projectId: string,
  id: string,
  patch: Partial<{
    status: FeedbackStatus;
    visibility: "public" | "internal";
    kind: FeedbackKind;
    title: string;
    body: string;
    topicId: string | null;
    pinned: boolean;
    hidden: boolean;
    releaseId: string | null;
  }>,
): Promise<{ item: FeedbackItem }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/feedback/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function addOwnerComment(
  projectId: string,
  id: string,
  input: { body: string; internal?: boolean; parentId?: string | null },
): Promise<{ id: string }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/feedback/${encodeURIComponent(id)}/comments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchOwnerReleases(projectId: string): Promise<{ releases: OwnerRelease[] }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/releases`);
}

export function createRelease(
  projectId: string,
  input: {
    title: string;
    body: string;
    date?: string;
    tags?: string[];
    points?: string[];
    published?: boolean;
    scheduledAt?: string | null;
    feedbackIds?: string[];
  },
): Promise<{ id: string }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/releases`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRelease(
  projectId: string,
  id: string,
  input: Partial<{
    title: string;
    body: string;
    date: string;
    tags: string[];
    points: string[];
    published: boolean;
    scheduledAt: string | null;
    feedbackIds: string[];
  }>,
): Promise<{ ok: boolean }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/releases/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function publishRelease(projectId: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/releases/${encodeURIComponent(id)}/publish`, {
    method: "POST",
  });
}

export function deleteRelease(projectId: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/releases/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function fetchWorkspaceMembers(
  projectId: string,
  params: { q?: string; limit?: number; cursor?: string } = {},
): Promise<{ members: WorkspaceMemberRow[]; nextCursor: string | null }> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/members${suffix}`);
}

export function fetchWorkspaceMember(
  projectId: string,
  id: string,
): Promise<{
  member: {
    id: string;
    email: string;
    name: string | null;
    avatarUrl: string | null;
    source: string;
    emailHealth: string;
    notifyStatusChanges: boolean;
    notifyReleases: boolean;
    emailOptedOutAt: string | null;
    firstSeenAt: string;
    lastSeenAt: string | null;
  };
  waitlistEntries: Array<Record<string, unknown>>;
  feedback: FeedbackItem[];
  emails: Array<Record<string, unknown>>;
}> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/members/${encodeURIComponent(id)}`);
}

export function updateWorkspaceMember(
  projectId: string,
  id: string,
  patch: { notifyStatusChanges?: boolean; notifyReleases?: boolean; emailOptedOut?: boolean },
): Promise<{ ok: boolean }> {
  return request(`/api/workspaces/${encodeURIComponent(projectId)}/members/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}
