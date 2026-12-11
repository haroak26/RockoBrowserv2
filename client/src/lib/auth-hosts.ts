import {
  APP_ORIGIN,
  AUTH_HOST,
  AUTH_ORIGIN,
  STACK_HOST,
  isDevelopmentHost,
  normalizeHost,
} from "@shared/host";
import { stackPath } from "./stack-url";

export type AuthFlow = "waitimo" | "devbase";

/** WaitBase auth flows live under `/auth/devbase/*`; everything else is Rocko. */
export function authFlowFromPath(pathname = window.location.pathname): AuthFlow {
  return /^\/auth\/devbase(?:\/|$)/.test(pathname) ? "devbase" : "waitimo";
}

/** Canonical auth page for the current flow. */
export function authPagePath(page: string, flow: AuthFlow = "waitimo"): string {
  return flow === "devbase" ? `/auth/devbase/${page}` : `/auth/${page}`;
}

/** WaitBase host paths are top-level; strip the main app's `/devbase` (or legacy `/stack`) prefix. */
export function devbasePath(path: string | null | undefined): string {
  if (!path || path === "/") return "/home";
  const value = path.startsWith("/") ? path : `/${path}`;
  if (value === "/devbase" || value === "/stack") return "/home";
  if (value.startsWith("/devbase/")) return value.slice("/devbase".length);
  if (value.startsWith("/stack/")) return value.slice("/stack".length);
  return value;
}

/** Absolute WaitBase app URL, preserving local development's `/devbase` prefix. */
export function devbaseAppUrl(path: string | null = "/home"): string {
  const target = devbasePath(path);
  if (typeof window !== "undefined" && isDevelopmentHost(window.location.hostname)) {
    return stackPath(target);
  }
  return `https://${STACK_HOST}${target}`;
}

export function isAbsoluteUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** True when the current browser is on the standalone auth/onboarding host. */
export function isAuthHost(hostname = window.location.hostname): boolean {
  return normalizeHost(hostname) === AUTH_HOST;
}

function splitPath(path: string): { pathname: string; suffix: string } {
  try {
    const url = new URL(path, window.location.origin);
    return { pathname: url.pathname, suffix: `${url.search}${url.hash}` };
  } catch {
    return { pathname: path.startsWith("/") ? path : `/${path}`, suffix: "" };
  }
}

/**
 * Link to an auth page. On the auth host and in local/Replit development this
 * stays relative; everywhere else it points at the standalone auth deployment.
 */
export function authUrl(path: string): string {
  if (isAuthHost() || isDevelopmentHost(window.location.hostname)) return path;
  const { pathname, suffix } = splitPath(path);
  return `${AUTH_ORIGIN}${pathname}${suffix}`;
}

/**
 * Link to an app page. On the auth host this points at the canonical app
 * origin; elsewhere it stays relative so previews and self-hosted installs
 * keep working on their own origin.
 */
export function appUrl(path: string): string {
  if (!isAuthHost()) return path;
  const { pathname, suffix } = splitPath(path);
  return `${APP_ORIGIN}${pathname}${suffix}`;
}

/** Navigate to an app page, using a full navigation when the host changes. */
export function navigateToApp(path: string): void {
  window.location.assign(appUrl(path));
}

/**
 * Post-auth destination shared by password, Google, TOTP and verification.
 *
 * Rocko is browser-first, so every successful sign-in lands in the browser
 * unless the flow supplied its own safe in-app `next` path.
 */
export function postAuthDestination(
  _user: unknown,
  next?: string | null,
  _flow: AuthFlow = "waitimo",
): string {
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
  const target = safeNext ?? "/browser";
  return target.startsWith("/auth") ? "/browser" : target;
}
