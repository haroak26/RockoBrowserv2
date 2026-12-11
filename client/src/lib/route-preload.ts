/**
 * Route chunk warm-up.
 *
 * The app shell is eager, but most screens are code-split. Without warming,
 * the first visit to a screen pays a network round trip and shows a fallback.
 * Hover/focus starts the import before the click lands, and the idle warm-up
 * pulls the primary screens in the background after the shell mounts.
 *
 * Dynamic imports are cached by the module graph, so repeating a prefetch is
 * free. Failures are ignored; the real lazy route reports them if it mounts.
 */

import type { QueryClient } from "@tanstack/react-query";
import { fetchWithTimeout } from "@/lib/http";

type RouteEntry = {
  id: string;
  /** Path test, receives a normalized pathname (no query or hash). */
  test: (path: string) => boolean;
  load: () => Promise<unknown>;
  /** Warm with the shell after login instead of only on hover. */
  primary?: boolean;
  /** Path used by the idle warm-up. */
  warmPath?: string;
};

const starts = (prefix: string) => (path: string) =>
  path === prefix || path.startsWith(`${prefix}/`);
const exact = (route: string) => (path: string) => path === route;

const APP_ROUTES: RouteEntry[] = [
  { id: "home", test: exact("/workspaces/home"), load: () => import("@/pages/HomePage"), primary: true, warmPath: "/workspaces/home" },
  { id: "stage", test: exact("/workspaces/stage"), load: () => import("@/pages/StagePage") },
  { id: "members", test: exact("/workspaces/members"), load: () => import("@/pages/MembersPage"), primary: true, warmPath: "/workspaces/members" },
  { id: "waitlists", test: exact("/workspaces/waitlists"), load: () => import("@/pages/WaitlistsPage"), primary: true, warmPath: "/workspaces/waitlists" },
  { id: "boards", test: exact("/workspaces/boards"), load: () => import("@/pages/BoardsPage"), primary: true, warmPath: "/workspaces/boards" },
  { id: "analytics", test: exact("/workspaces/analytics"), load: () => import("@/pages/AnalyticsPage") },
  { id: "community", test: (path) => path === "/community" || path === "/boards" || path === "/boards/edit" || /^\/boards\/[^/]+\/edit$/.test(path), load: () => import("@/pages/CommunityEditorPage"), primary: true, warmPath: "/boards/edit" },
  { id: "feedback", test: exact("/boards/feedback"), load: () => import("@/pages/CommunityFeedbackPage"), primary: true, warmPath: "/boards/feedback" },
  { id: "roadmap", test: exact("/boards/roadmap"), load: () => import("@/pages/CommunityRoadmapPage"), primary: true, warmPath: "/boards/roadmap" },
  { id: "changelog", test: exact("/boards/changelog"), load: () => import("@/pages/CommunityChangelogPage"), primary: true, warmPath: "/boards/changelog" },

  { id: "waitlist-editor", test: (path) => /^\/workspaces\/waitlists\/[^/]+$/.test(path), load: () => import("@/pages/WaitlistEditorPage") },
  { id: "reward-editor", test: (path) => /^\/workspaces\/rewards\/[^/]+$/.test(path), load: () => import("@/pages/RewardEditorPage") },
  { id: "rewards", test: exact("/workspaces/rewards"), load: () => import("@/pages/RewardsPage") },
  { id: "broadcast", test: exact("/workspaces/broadcast"), load: () => import("@/pages/BroadcastPage") },
  { id: "broadcast-editor", test: (path) => /^\/workspaces\/broadcast\/[^/]+$/.test(path), load: () => import("@/pages/BroadcastEditorPage") },
  { id: "settings", test: starts("/workspaces/configure"), load: () => import("@/pages/ProjectSettingsPage") },
  { id: "feedback-editor", test: (path) => /^\/boards\/feedback\/[^/]+$/.test(path), load: () => import("@/pages/FeedbackEditorPage") },
  { id: "roadmap-editor", test: (path) => /^\/boards\/roadmap\/[^/]+$/.test(path), load: () => import("@/pages/RoadmapEditorPage") },
  { id: "changelog-editor", test: (path) => /^\/boards\/changelog\/[^/]+$/.test(path), load: () => import("@/pages/ChangelogEditorPage") },
  { id: "widget", test: starts("/boards/widget"), load: () => import("@/pages/CommunityWidgetPage") },
  { id: "account", test: starts("/account"), load: () => import("@/pages/Account") },
  { id: "admin", test: starts("/private/admin"), load: () => import("@/pages/private/AdminGate") },
  { id: "onboarding", test: starts("/auth/onboarding"), load: () => import("@/pages/Onboarding") },

  { id: "compare", test: exact("/compare"), load: () => import("@/pages/Compare") },
  { id: "compare-article", test: starts("/compare/"), load: () => import("@/pages/CompareArticle") },

  { id: "public-waitlist", test: (path) => /^\/(?:[^/]+\/)?w(?:$|\/)/.test(path) && !path.endsWith("/confirmed"), load: () => import("@/pages/PublicWaitlistPage") },
  { id: "waitlist-confirmed", test: (path) => /^\/(?:[^/]+\/)?w\/[^/]+\/confirmed$/.test(path), load: () => import("@/pages/WaitlistConfirmedPage") },
  { id: "public-community", test: (path) => /^\/(?:[^/]+\/)?c\/[^/]+$/.test(path) && !path.endsWith("/auth"), load: () => import("@/pages/PublicCommunityPage") },
  { id: "public-board", test: (path) => /^\/(?:[^/]+\/)?b\/[^/]+$/.test(path), load: () => import("@/pages/PublicBoardPage") },
  { id: "public-boards", test: (path) => /^\/(?:[^/]+\/)?boards$/.test(path), load: () => import("@/pages/PublicBoardsPage") },
  { id: "member-auth", test: (path) => /^\/(?:[^/]+\/)?c\/[^/]+\/auth$/.test(path), load: () => import("@/pages/MemberAuthPage") },
  { id: "unsubscribe", test: starts("/unsubscribe"), load: () => import("@/pages/UnsubscribePage") },
];

const prefetched = new Set<string>();
let idleStarted = false;

function normalizePath(href: string): string {
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return "";
    return url.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return "";
  }
}

/** Warm the chunk that owns this link, if it is one of our lazy routes. */
export function prefetchRoute(href: string): void {
  const path = normalizePath(href);
  if (!path) return;
  const entry = APP_ROUTES.find((route) => route.test(path));
  if (!entry || prefetched.has(entry.id)) return;
  prefetched.add(entry.id);
  void entry.load().catch(() => {
    // A failed warm-up must not affect the page; drop the memo so a later
    // hover/click retries naturally.
    prefetched.delete(entry.id);
  });
}

const prefetchIdle: Array<{ key: string; at: number }> = [];
function shouldWarmNow(key: string): boolean {
  const now = Date.now();
  while (prefetchIdle.length > 80) prefetchIdle.shift();
  const existing = prefetchIdle.find((entry) => entry.key === key);
  if (existing && now - existing.at < 20_000) return false;
  if (existing) existing.at = now;
  else prefetchIdle.push({ key, at: now });
  return true;
}

async function fetchWaitlistsForPrefetch(projectId: string) {
  const res = await fetchWithTimeout(`/api/waitlists?projectId=${encodeURIComponent(projectId)}`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error("Failed to load waitlists");
  return res.json();
}

/**
 * Hover prefetching for the data behind an app destination, not just its
 * JavaScript chunk. Keys and fetchers mirror the pages so the first render
 * can come straight from cache.
 */
export function prefetchRouteData(
  queryClient: QueryClient,
  href: string,
  projectId: string | null | undefined,
): void {
  if (!projectId) return;
  const path = normalizePath(href);
  if (!path) return;

  const warm = (key: string, queryKey: unknown[], queryFn: () => Promise<unknown>, staleTime = 30_000) => {
    if (!shouldWarmNow(`${projectId}:${key}`)) return;
    if (queryClient.getQueryData(queryKey) !== undefined) return;
    void queryClient.prefetchQuery({ queryKey, queryFn, staleTime }).catch(() => {});
  };

  if (path === "/workspaces/home") {
    const key = `/api/waitlists?projectId=${projectId}`;
    warm(key, [key], () => fetchWaitlistsForPrefetch(projectId));
    warm(
      "waitlist-stats",
      ["/api/projects/waitlist-stats", projectId],
      async () => {
        const res = await fetchWithTimeout(
          `/api/projects/waitlist-stats?projectId=${encodeURIComponent(projectId)}`,
          { credentials: "include" },
        );
        if (!res.ok) throw new Error("Failed to load stats");
        return res.json();
      },
    );
    warm("home-feedback", ["home-live-feedback", projectId], () =>
      import("@/lib/feedback-api").then((m) => m.fetchOwnerFeedback(projectId, { limit: 10 })),
    );
    return;
  }

  if (path === "/workspaces/members") {
    warm(
      "members",
      ["workspace-members", projectId, ""],
      () =>
        import("@/lib/feedback-api").then((m) =>
          m.fetchWorkspaceMembers(projectId, { limit: 100 }),
        ),
    );
    return;
  }

  if (path === "/workspaces/waitlists") {
    const key = `/api/waitlists?projectId=${projectId}`;
    warm(key, [key], () => fetchWaitlistsForPrefetch(projectId));
    return;
  }

  if (path === "/workspaces/boards") {
    warm(
      "boards",
      ["boards", projectId],
      () => import("@/lib/boards-api").then((m) => m.fetchBoards(projectId)),
    );
    return;
  }

  const editorMatch = path.match(/^\/boards\/([^/]+)\/edit$/);
  if (path === "/boards/edit" || editorMatch) {
    const boardId = editorMatch ? decodeURIComponent(editorMatch[1]) : null;
    warm(
      "board-editor",
      ["board-editor", projectId, boardId ?? "default"],
      () =>
        import("@/lib/boards-api").then((m) =>
          m.fetchBoardEditor(projectId, boardId),
        ),
      60_000,
    );
    return;
  }

  if (path === "/boards/feedback") {
    warm(
      "owner-feedback",
      ["owner-feedback", projectId, "", "", "", ""],
      () =>
        import("@/lib/feedback-api").then((m) =>
          m.fetchOwnerFeedback(projectId, { limit: m.FEEDBACK_MAX_LIMIT }),
        ),
    );
    warm(
      "owner-releases",
      ["owner-releases", projectId],
      () => import("@/lib/feedback-api").then((m) => m.fetchOwnerReleases(projectId)),
    );
    return;
  }

  if (path === "/boards/roadmap" || path === "/boards/changelog") {
    warm(
      "community-insights",
      ["community-insights", projectId],
      () => import("@/lib/community-api").then((m) => m.fetchCommunityInsights(projectId)),
    );
  }
}

function shouldSkipIdlePrefetch(): boolean {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === "slow-2g" || connection.effectiveType === "2g";
}

function scheduleIdle(task: () => void, timeout = 2500): void {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(task, { timeout });
  } else {
    window.setTimeout(task, 900);
  }
}

/**
 * Warm the screens reachable from the app sidebar. Called once when the app
 * shell mounts; no-ops on metered/save-data connections and on repeat calls.
 */
export function prefetchAppRoutes(): void {
  if (idleStarted || typeof window === "undefined") return;
  idleStarted = true;
  if (shouldSkipIdlePrefetch()) return;

  // Warm every sidebar destination as soon as the shell is quiet. Waiting for
  // each import to finish before starting the next made the last tab feel
  // slow; these chunks are small and independent, so fetch them together.
  const primary = APP_ROUTES.filter((route) => route.primary && route.warmPath);
  scheduleIdle(() => {
    for (const entry of primary) {
      if (entry.warmPath) prefetchRoute(entry.warmPath);
    }
  }, 600);
}


