import type { NextFunction, Request, Response } from "express";
import { normalizeHost } from "@shared/host";

/**
 * Auth cookies can exist twice in one browser after the session and CSRF
 * cookies moved from host-only to the shared `.askrocko.com` domain: the old
 * host-only cookie is kept alongside the new domain-scoped one and is sent
 * first. Both `cookie-parser` and `express-session` keep the first value, so a
 * stale `connect.sid` shadows the live session and a stale `XSRF-TOKEN` makes
 * every unsafe request fail with "Invalid CSRF token".
 *
 * Browsers order same-name/same-path cookies oldest first, so the newest
 * (domain-scoped) cookie is the last one. Rewrite the header to keep it.
 */
const AUTH_COOKIE_NAMES = new Set(["connect.sid", "XSRF-TOKEN"]);

function cookieName(part: string): string {
  const equals = part.indexOf("=");
  return (equals === -1 ? part : part.slice(0, equals)).trim();
}

/** Keeps only the newest value of each auth cookie in a Cookie header. */
export function preferNewestAuthCookie(header: string): string {
  const parts = header
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  const newest = new Map<string, number>();
  parts.forEach((part, index) => {
    const name = cookieName(part);
    if (AUTH_COOKIE_NAMES.has(name)) newest.set(name, index);
  });
  return parts
    .filter((part, index) => {
      const name = cookieName(part);
      return !AUTH_COOKIE_NAMES.has(name) || newest.get(name) === index;
    })
    .join("; ");
}

export function preferNewestAuthCookies(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.cookie;
  if (!header) return next();
  const rewritten = preferNewestAuthCookie(header);
  if (rewritten !== header) req.headers.cookie = rewritten;
  next();
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (!value) return "";
  const raw = Array.isArray(value) ? value[0] : value;
  return raw.split(",")[0]?.trim() ?? "";
}

/** The browser-facing host, even behind the Cloudflare Pages proxy. */
export function requestHostname(req?: Request): string {
  if (!req) return "";
  const forwarded = firstHeaderValue(req.headers?.["x-forwarded-host"]);
  const host = forwarded || firstHeaderValue(req.headers?.["host"]) || req.hostname || "";
  return normalizeHost(host);
}

/**
 * Drops a configured cookie domain when the request host does not belong to
 * it. A browser rejects `Domain=.askrocko.com` on `acme.askrocko.site` or a
 * customer domain, which would leave member auth without a session or CSRF
 * cookie. Returning undefined makes the cookie host-only instead.
 */
export function hostScopedCookieDomain(
  domain: string | undefined,
  hostname: string,
): string | undefined {
  if (!domain) return undefined;
  const host = normalizeHost(hostname);
  if (!host) return domain;
  const bare = domain.replace(/^\./, "").toLowerCase();
  return host === bare || host.endsWith(`.${bare}`) ? domain : undefined;
}
