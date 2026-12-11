/**
 * Widget API client.
 *
 * The widget dashboard reads the workspace's single widget (settings, embed
 * snippet, connection status and counters), saves settings back and triages
 * the submissions inbox. The public embed never touches these endpoints, it
 * calls /api/public/widgets/*.
 */

import {
  WIDGET_SUBMISSION_STATUSES,
  type WidgetSubmissionStatus,
} from "@shared/schema";
import {
  normalizeWidgetCommunityInfo,
  normalizeWidgetConfig,
  normalizeWidgetContent,
  normalizeWidgetJoinWaitlists,
  type WidgetCommunityInfo,
  type WidgetConfig,
  type WidgetContent,
  type WidgetJoinWaitlist,
} from "@shared/widget";

export type { WidgetSubmissionStatus };

export type WidgetStatus = "disabled" | "pending" | "connected";

export type WidgetDto = {
  id: string;
  embedKey: string;
  status: WidgetStatus;
  config: WidgetConfig;
  /** Real community content shown in the widget's content tabs. */
  content: WidgetContent;
  /** The community behind the widget, used for sign-in. */
  community: WidgetCommunityInfo | null;
  /** Every waitlist in the workspace the Join tab can point at. */
  availableWaitlists: WidgetJoinWaitlist[];
  openCount: number;
  submissionCount: number;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
  scriptUrl: string;
  embedSnippet: string;
  /** Whether the workspace's plan can remove Rocko branding. */
  planAllowsHideBranding: boolean;
};

export type WidgetSubmissionDto = {
  id: string;
  stack: string;
  message: string;
  status: WidgetSubmissionStatus;
  createdAt: string;
};

export type WidgetSubmissionsDto = {
  submissions: WidgetSubmissionDto[];
  /** Aggregates over every row, not just the ones the list returns. */
  counts: { total: number; new: number };
};

function toCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
}

function toIsoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function toWidgetStatus(value: unknown): WidgetStatus {
  return value === "connected" || value === "pending" ? value : "disabled";
}

function normalizeWidgetDto(raw: unknown): WidgetDto {
  const row = (raw ?? {}) as Partial<WidgetDto>;
  return {
    id: String(row.id ?? ""),
    embedKey: String(row.embedKey ?? ""),
    status: toWidgetStatus(row.status),
    config: normalizeWidgetConfig(row.config),
    content: normalizeWidgetContent(row.content),
    community: normalizeWidgetCommunityInfo(row.community),
    availableWaitlists: normalizeWidgetJoinWaitlists(row.availableWaitlists),
    openCount: toCount(row.openCount),
    submissionCount: toCount(row.submissionCount),
    firstOpenedAt: toIsoOrNull(row.firstOpenedAt),
    lastOpenedAt: toIsoOrNull(row.lastOpenedAt),
    createdAt: String(row.createdAt ?? ""),
    updatedAt: String(row.updatedAt ?? ""),
    scriptUrl: String(row.scriptUrl ?? ""),
    embedSnippet: String(row.embedSnippet ?? ""),
    planAllowsHideBranding: row.planAllowsHideBranding === true,
  };
}

function toSubmissionStatus(value: unknown): WidgetSubmissionStatus {
  return (WIDGET_SUBMISSION_STATUSES as readonly string[]).includes(value as string)
    ? (value as WidgetSubmissionStatus)
    : "new";
}

function normalizeSubmission(raw: unknown): WidgetSubmissionDto {
  const row = (raw ?? {}) as Partial<WidgetSubmissionDto>;
  return {
    id: String(row.id ?? ""),
    stack: String(row.stack ?? ""),
    message: String(row.message ?? ""),
    status: toSubmissionStatus(row.status),
    createdAt: String(row.createdAt ?? ""),
  };
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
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

/** Loads the workspace's widget, creating it on first visit. */
export async function fetchMyWidget(projectId: string): Promise<WidgetDto> {
  const data = await request<{ widget: unknown }>(
    `/api/widgets/mine?projectId=${encodeURIComponent(projectId)}`,
  );
  return normalizeWidgetDto(data.widget);
}

export async function saveMyWidget(
  projectId: string,
  config: WidgetConfig,
): Promise<WidgetDto> {
  const data = await request<{ widget: unknown }>("/api/widgets/mine", {
    method: "PUT",
    body: JSON.stringify({ projectId, config }),
  });
  return normalizeWidgetDto(data.widget);
}

/** Turns the widget on so the embed snippet becomes available. Idempotent. */
export async function enableMyWidget(projectId: string): Promise<WidgetDto> {
  const data = await request<{ widget: unknown }>("/api/widgets/mine/enable", {
    method: "POST",
    body: JSON.stringify({ projectId }),
  });
  return normalizeWidgetDto(data.widget);
}

/** Loads the widget inbox: newest-first submissions plus filter counts. */
export async function fetchWidgetSubmissions(projectId: string): Promise<WidgetSubmissionsDto> {
  const data = await request<{ submissions?: unknown[]; counts?: { total?: unknown; new?: unknown } }>(
    `/api/widgets/mine/submissions?projectId=${encodeURIComponent(projectId)}`,
  );
  const rows = Array.isArray(data.submissions) ? data.submissions.map(normalizeSubmission) : [];
  return {
    submissions: rows,
    counts: {
      total: toCount(data.counts?.total ?? rows.length),
      new: toCount(data.counts?.new ?? rows.filter((row) => row.status === "new").length),
    },
  };
}

export async function updateWidgetSubmission(
  projectId: string,
  id: string,
  status: WidgetSubmissionStatus,
): Promise<WidgetSubmissionDto> {
  const data = await request<{ submission: unknown }>(
    `/api/widgets/mine/submissions/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify({ projectId, status }) },
  );
  return normalizeSubmission(data.submission);
}

export async function deleteWidgetSubmission(projectId: string, id: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/widgets/mine/submissions/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}
