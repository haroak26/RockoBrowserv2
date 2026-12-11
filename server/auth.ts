/**
 * Session plumbing for the in-house credential store.
 *
 * The signed-in identity lives in the Express session as `userId`; every
 * request re-resolves it against the `users` table so suspension, deletion and
 * account-status changes take effect immediately. There is no external
 * identity provider and no Passport strategy.
 */
import { randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { User } from "@shared/schema";
import { storage } from "./storage";
import { getMemberAccountById } from "./lib/member/accounts";
import { hostScopedCookieDomain, requestHostname } from "./lib/auth-cookies";

export const SESSION_COOKIE = "connect.sid";

const LOCAL_USER_EMAIL = (process.env.ROCKO_LOCAL_USER_EMAIL ?? "").trim() || "local@rocko.dev";
const LOCAL_USER_USERNAME = (process.env.ROCKO_LOCAL_USER_USERNAME ?? "").trim() || "local";

let localUser: User | null = null;
let localUserLoad: Promise<User | null> | null = null;
let localUserRetryAt = 0;

/** Anonymous installs share one persisted local owner unless explicitly disabled. */
export function localAuthEnabled(): boolean {
  const raw = (process.env.ROCKO_LOCAL_USER ?? "on").trim().toLowerCase();
  return !["off", "false", "0", "no", "disabled"].includes(raw);
}

function loadLocalUser(): Promise<User | null> {
  if (!localAuthEnabled()) return Promise.resolve(null);
  if (localUser) return Promise.resolve(localUser);
  if (Date.now() < localUserRetryAt) return Promise.resolve(null);
  localUserLoad ??= (async () => {
    try {
      let user =
        (await storage.getUserByEmail(LOCAL_USER_EMAIL)) ??
        (await storage.getUserByUsername(LOCAL_USER_USERNAME));
      if (!user) {
        try {
          user = await storage.createUser({
            username: LOCAL_USER_USERNAME,
            email: LOCAL_USER_EMAIL,
            password: randomBytes(32).toString("base64url"),
            displayName: "Local workspace",
            emailVerified: true,
          });
        } catch {
          // Another process may have created the shared owner first.
          user =
            (await storage.getUserByEmail(LOCAL_USER_EMAIL)) ??
            (await storage.getUserByUsername(LOCAL_USER_USERNAME));
        }
      }
      if (!user || user.accountStatus !== "active") return null;
      localUser = user;
      return user;
    } catch (err) {
      localUserRetryAt = Date.now() + 30_000;
      console.error("[auth] local user unavailable:", err);
      return null;
    }
  })().finally(() => {
    localUserLoad = null;
  });
  return localUserLoad;
}

/**
 * Domain shared by the app and the standalone auth host.
 *
 * The auth/onboarding bundle runs on `auth.askrocko.com`, so a host-only cookie
 * minted there would not be sent to `askrocko.com` (and vice versa). Setting an
 * explicit parent domain lets one session cover both. Self-hosted installs can
 * override it with SESSION_COOKIE_DOMAIN, or set it to "off" for host-only
 * cookies.
 *
 * Customer domains and free `<workspace>.askrocko.site` sites cannot receive a
 * `.askrocko.com` cookie, so those requests must stay host-only or the browser
 * silently drops both the session and CSRF cookies.
 */
export function sessionCookieDomain(req?: Request): string | undefined {
  const explicit = (process.env.SESSION_COOKIE_DOMAIN ?? "").trim();
  if (explicit.toLowerCase() === "off") return undefined;

  let domain = explicit;
  if (!domain) {
    // Brand deployments work without extra configuration; every other origin
    // keeps host-only cookies unless the operator opts in explicitly.
    if (process.env.NODE_ENV !== "production") return undefined;
    try {
      const host = new URL(process.env.PUBLIC_URL ?? "").hostname.toLowerCase();
      if (host === "askrocko.com" || host.endsWith(".askrocko.com")) domain = ".askrocko.com";
    } catch {
      // Invalid/absent PUBLIC_URL: stay host-only.
    }
  }
  if (!domain) return undefined;
  if (!req) return domain;

  // Never emit a Domain the browser will reject for this request's host.
  return hostScopedCookieDomain(domain, requestHostname(req));
}

/** Cookie options shared by clearCookie calls for the session cookie. */
export function sessionCookieClearOptions(req?: Request): {
  domain?: string;
  path: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
} {
  const domain = sessionCookieDomain(req);
  return {
    ...(domain ? { domain } : {}),
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  };
}

/**
 * Resolves `req.session.userId` into `req.user`. Requests without a session,
 * or whose account is missing/suspended, stay anonymous.
 */
export async function attachSessionUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const userId = req.session?.userId;
  if (!userId) {
    const local = await loadLocalUser();
    if (local) {
      req.user = local as unknown as Express.User;
      if (req.session) {
        req.session.userId = local.id;
        req.session.userVersion = local.sessionVersion ?? 0;
      }
    }
    return next();
  }
  try {
    const user = await storage.getUserById(userId);
    if (!user || user.accountStatus !== "active") {
      return next();
    }
    // Password changes and resets bump this version. Sessions minted before
    // the change stop authenticating even if they were never tracked.
    const sessionVersion = req.session.userVersion ?? 0;
    if (sessionVersion !== (user.sessionVersion ?? 0)) {
      delete req.session.userId;
      delete req.session.userVersion;
      return next();
    }
    req.user = user as unknown as Express.User;
  } catch (err) {
    console.error("[auth] failed to load session user:", err);
  }
  next();
}

/**
 * Mints a fresh session for `user` (session-fixation safe: the pre-login
 * session id is discarded) while carrying the CSRF token across so the
 * double-submit cookie stays in sync.
 */
export function establishSession(req: Request, user: User): Promise<void> {
  return new Promise((resolve, reject) => {
    const csrfToken = (req.session as { csrfToken?: string } | undefined)?.csrfToken;
    req.session.regenerate((regenerateErr) => {
      if (regenerateErr) return reject(regenerateErr);
      req.session.userId = user.id;
      req.session.userVersion = user.sessionVersion ?? 0;
      if (csrfToken) req.session.csrfToken = csrfToken;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

/** Destroys the session and clears the session cookie. */
export function destroySession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Resolves `req.session.subscriberId` into `req.subscriber`. This is the
 * waitlist subscriber identity — separate from product `users` — and stays
 * anonymous when the account is missing or disabled.
 */
export async function attachSessionSubscriber(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const subscriberId = req.session?.subscriberId;
  if (!subscriberId) return next();
  try {
    const account = await getMemberAccountById(subscriberId);
    // A password set or reset bumps the account version, which invalidates
    // every session minted before it. Sessions older than this feature carry
    // no version and count as version 0.
    const sessionVersion = req.session.subscriberSessionVersion ?? 0;
    if (
      account &&
      account.status === "active" &&
      sessionVersion === (account.sessionVersion ?? 0)
    ) {
      req.subscriber = account;
    }
  } catch (err) {
    console.error("[auth] failed to load session subscriber:", err);
  }
  next();
}

/**
 * Signs a subscriber in with a fresh session id (session-fixation safe). The
 * product-user identity that may share the browser is carried across, so an
 * owner signing into a community is not logged out of the app.
 */
export function establishSubscriberSession(
  req: Request,
  subscriberId: string,
  sessionVersion = 0,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const csrfToken = (req.session as { csrfToken?: string } | undefined)?.csrfToken;
    const userId = req.session?.userId;
    const userVersion = req.session?.userVersion;
    req.session.regenerate((regenerateErr) => {
      if (regenerateErr) return reject(regenerateErr);
      req.session.subscriberId = subscriberId;
      req.session.subscriberSessionVersion = sessionVersion;
      if (userId) {
        req.session.userId = userId;
        req.session.userVersion = userVersion ?? 0;
      }
      if (csrfToken) req.session.csrfToken = csrfToken;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

/** Clears only the member identity from the shared session. */
export function clearSubscriberSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    delete req.session.subscriberId;
    delete req.session.subscriberSessionVersion;
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}
