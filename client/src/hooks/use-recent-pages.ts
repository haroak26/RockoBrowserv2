import { useEffect, useRef } from "react";
import { useLocation } from "wouter";

/**
 * Records the signed-in user's in-app page visits so the home dashboard's
 * Recent column can show where they were. One row per canonical path; the
 * server keeps the newest dozen and ignores unknown routes.
 */

const MAX_LABEL = 120;

/** Static page titles, keyed by canonical path. */
const PAGE_LABELS: Record<string, string> = {
  "/workspaces/home": "Home",
  "/workspaces/stage": "Stage",
  "/workspaces/waitlists": "Waitlists",
  "/workspaces/boards": "Boards",
  "/workspaces/members": "Members",
  "/workspaces/analytics": "Metrics",
  "/workspaces/rewards": "Rewards",
  "/workspaces/configure": "Workspace settings",
  "/workspaces/broadcast": "Broadcast",
  "/workspaces/configure/broadcast": "Broadcast",
  "/boards": "Board editor",
  "/boards/edit": "Board editor",
  "/boards/feedback": "Feedback",
  "/boards/roadmap": "Roadmap",
  "/boards/changelog": "Changelog",
  "/boards/updates": "Updates",
  "/boards/widget": "Widget",
  "/account": "Overview",
  "/account/profile": "Profile",
  "/account/sessions": "Sessions",
  "/account/security": "Security",
  "/account/mcp": "MCP",
  "/account/connectors": "Connectors",
  "/account/data": "Data",
  "/account/audit": "Audit",
  "/account/actions": "Danger zone",
};

/** Collapse record ids so deep editors don't create one row per record. */
export function canonicalRecentPath(pathname: string): string {
  const clean = pathname.split("?")[0].split("#")[0].replace(/\/+$/, "");
  const segments = clean.split("/").filter(Boolean);
  if (
    segments[0] === "workspaces" &&
    (segments[1] === "waitlists" || segments[1] === "rewards" || segments[1] === "broadcast") &&
    segments[2]
  ) {
    return `/workspaces/${segments[1]}`;
  }
  if (segments[0] === "boards" && (segments[1] === "changelog" || segments[1] === "roadmap") && segments[2]) {
    return `/boards/${segments[1]}`;
  }
  if (segments[0] === "boards" && segments[2] === "edit") {
    return "/workspaces/boards";
  }
  if (segments[0] === "workspaces" && segments[1] === "configure") {
    return "/workspaces/configure";
  }
  return clean;
}

function prettifySegment(segment: string): string {
  return segment
    .replace(/-/g, " ")
    .replace(/^\w/, (char) => char.toUpperCase());
}

export function recentPageLabel(path: string): string {
  const direct = PAGE_LABELS[path];
  if (direct) return direct;
  const segments = path.split("/").filter(Boolean);
  const last = segments[segments.length - 1] ?? "Page";
  return prettifySegment(last);
}

/** "account / billing", the route with breathing room around each slash. */
export function recentPageRoute(path: string): string {
  return path.split("/").filter(Boolean).join(" / ");
}

function shouldRecord(path: string): boolean {
  if (!path.startsWith("/") || path === "/") return false;
  if (path.startsWith("/auth/")) return false;
  return true;
}

export function useRecentPageTracking(enabled = true) {
  const [location] = useLocation();
  const sentRef = useRef("");

  useEffect(() => {
    if (!enabled || !shouldRecord(location)) return;
    const path = canonicalRecentPath(location);
    if (!path || path === sentRef.current) return;
    const label = recentPageLabel(path).slice(0, MAX_LABEL);
    // Let fast navigation settle before recording, so link-hopping doesn't
    // write every intermediate route.
    const timer = window.setTimeout(() => {
      sentRef.current = path;
      void fetch("/api/me/recent-pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        keepalive: true,
        body: JSON.stringify({ path, label }),
      }).catch(() => {});
    }, 800);
    return () => window.clearTimeout(timer);
  }, [location, enabled]);
}
