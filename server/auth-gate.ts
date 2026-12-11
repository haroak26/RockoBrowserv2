/**
 * Global auth availability switch.
 *
 * `ALLOW_AUTH` defaults to enabled. Set it to "disabled" (or
 * "false"/"0"/"off"/"no") to shut the credential flow down: browser
 * navigations are redirected to /auth/unavailable and auth API calls receive
 * a 403. Logout and the public status probe stay reachable so existing
 * sessions can always sign out.
 */
const DISABLED_VALUES = new Set(["disabled", "false", "0", "off", "no"]);

export function isAuthEnabled(): boolean {
  const raw = (process.env.ALLOW_AUTH ?? "enabled").trim().toLowerCase();
  return !DISABLED_VALUES.has(raw);
}

/**
 * Optional public explanation shown on /auth/unavailable. Set
 * AUTH_ACCESS_REASON in the environment; when unset the page omits the note.
 */
export function getAuthAccessReason(): string | null {
  const reason = process.env.AUTH_ACCESS_REASON?.trim();
  return reason ? reason.slice(0, 280) : null;
}

/** Paths that belong to the credential flow and are gated by ALLOW_AUTH. */
export function isAuthPath(path: string): boolean {
  if (path === "/auth/unavailable" || path.startsWith("/auth/unavailable/")) return false;
  if (path === "/api/auth/v2/logout" || path === "/api/auth/v2/status") return false;
  return (
    path === "/auth" ||
    path.startsWith("/auth/") ||
    path.startsWith("/api/auth/") ||
    path === "/api/me/verify-email" ||
    path === "/api/me/verify-email-change" ||
    path === "/api/me/resend-verification" ||
    path.startsWith("/api/me/2fa/") ||
    path.startsWith("/api/me/switch/")
  );
}
