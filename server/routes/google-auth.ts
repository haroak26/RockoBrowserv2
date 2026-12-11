/**
 * Google sign-in for /api/auth/v2.
 *
 * Uses the OAuth 2.0 authorization-code flow against Google's OpenID Connect
 * endpoints. The browser leaves the SPA for accounts.google.com and comes back
 * to the callback below, which resolves (or creates) the product account and
 * mints the normal Express session.
 *
 * A Google account is trusted for its email address (Google verifies it), so
 * new users skip the 6-digit PIN and land straight on the workspace step of
 * onboarding. The username is generated from the profile name or email local
 * part, and accounts are stored with an unusable `oauth_…` password marker —
 * they sign in with Google or set a real password later via forgot-password.
 *
 * Configuration: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The authorized
 * redirect URI in the Google Cloud console must be
 * `<PUBLIC_URL>/api/auth/v2/google/callback`.
 */
import type { Express, Request, Response } from "express";
import { randomBytes } from "crypto";
import { and, eq } from "drizzle-orm";
import { storage } from "../storage";
import { db } from "../db";
import { communities, projects, type SubscriberAccount } from "@shared/schema";
import { establishSession } from "../auth";
import { isAuthEnabled } from "../auth-gate";
import { buildOnboardingSession } from "../onboarding-session";
import { addToProductUpdatesAudience } from "../resend";
import { isSignupBlockedError } from "../lib/account/abuse";
import {
  ensureDirectMemberAccount,
  ensurePasswordlessMemberAccount,
  findMemberAccount,
  hasConfirmedMembershipInCommunity,
  hasWaitlistMembershipInCommunity,
  issueOauthHandoffToken,
} from "../lib/member/accounts";
import {
  publicCommunityAuthPath,
  workspaceSiteCommunityAuthUrl,
} from "@shared/public-urls";
import {
  communityAllowsDirectSignup,
  effectiveCommunityConfig,
  normalizeCommunityConfig,
} from "@shared/community";
import { communityBaseUrl, communityOrigins } from "../lib/member/urls";
import {
  authRateLimiter,
  audit,
  checkAndNotifyNewDevice,
  createLoginChallenge,
  getPublicUrl,
  trackUserSession,
} from "./helpers";
import type { User } from "@shared/schema";
import {
  DEVBASE_ACCOUNT,
  WAITIMO_ACCOUNT,
  accountKindFromSignupIntent,
  isAccountKind,
  type AccountKind,
} from "@shared/accounts";
import { STACK_HOST } from "@shared/host";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

const USERNAME_MAX = 24;

type GoogleOAuthSession = {
  googleOAuth?: {
    state: string;
    next: string | null;
    from: "login" | "signup";
    /** WaitBase auth flow, used to return to the board and default new accounts. */
    flow?: "devbase" | "waitimo";
    /** Starting kind for a new account created by this Google flow. */
    accountKind?: AccountKind;
    /** Set when the flow was started from a community sign-in page. */
    community?: { workspaceSlug: string; slug: string };
    /** Tenant origin that should receive the member session after Google. */
    returnOrigin?: string | null;
  };
};

type GoogleProfile = {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
};

/** True when both Google OAuth credentials are configured. */
export function googleAuthConfigured(): boolean {
  return Boolean(
    (process.env.GOOGLE_CLIENT_ID ?? "").trim() &&
      (process.env.GOOGLE_CLIENT_SECRET ?? "").trim(),
  );
}

function googleRedirectUri(req: Request): string {
  return `${getPublicUrl(req)}/api/auth/v2/google/callback`;
}

/** Only same-origin paths may be used as post-auth redirect targets. */
function safeNext(value: unknown): string | null {
  const next = String(value ?? "").trim();
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  return next;
}

function safeOrigin(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function authErrorPage(
  from: "login" | "signup",
  code: string,
  flow: "devbase" | "waitimo" = "waitimo",
): string {
  const prefix = flow === "devbase" ? "/auth/devbase" : "/auth";
  return `${prefix}/${from === "signup" ? "signup" : "login"}?error=${encodeURIComponent(code)}`;
}

/** Absolute WaitBase URL for post-OAuth redirects. */
function devbaseAppUrl(path = "/home"): string {
  let target = path && path !== "/" ? (path.startsWith("/") ? path : `/${path}`) : "/home";
  if (target === "/devbase" || target === "/stack") target = "/home";
  else if (target.startsWith("/devbase/")) target = target.slice("/devbase".length);
  else if (target.startsWith("/stack/")) target = target.slice("/stack".length);
  return `https://${STACK_HOST}${target}`;
}

/**
 * A username that satisfies the signup rules (`[a-z0-9_]{3,24}`).
 * Prefers the profile name, falls back to the email local part, and appends a
 * numeric suffix until the value is free.
 */
export async function generateUsernameForGoogle(
  name: string | null | undefined,
  email: string,
): Promise<string> {
  const clean = (value: string) =>
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  const fromName = name ? clean(name) : "";
  const fromEmail = clean((email.split("@")[0] ?? "").replace(/[^a-z0-9_]/g, "_"));
  let base = (fromName || fromEmail || "user").slice(0, USERNAME_MAX);
  if (base.length < 3) base = `${base}user`.slice(0, USERNAME_MAX);

  if (!(await storage.getUserByUsername(base))) return base;
  for (let suffix = 2; suffix < 100; suffix++) {
    const tail = String(suffix);
    const candidate = `${base.slice(0, USERNAME_MAX - tail.length)}${tail}`;
    if (!(await storage.getUserByUsername(candidate))) return candidate;
  }
  return `user_${randomBytes(4).toString("hex")}`;
}

async function exchangeGoogleCode(
  req: Request,
  code: string,
): Promise<GoogleProfile> {
  const redirectUri = googleRedirectUri(req);
  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: (process.env.GOOGLE_CLIENT_ID ?? "").trim(),
      client_secret: (process.env.GOOGLE_CLIENT_SECRET ?? "").trim(),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const tokens = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokens.access_token) {
    throw new Error(tokens.error_description ?? tokens.error ?? "Google token exchange failed");
  }

  const infoRes = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const profile = (await infoRes.json().catch(() => ({}))) as GoogleProfile;
  if (!infoRes.ok || !profile.email) {
    throw new Error("Could not read the Google profile");
  }
  return profile;
}

/** Finds or creates the product user for a Google profile. */
async function resolveGoogleUser(
  profile: GoogleProfile,
  requestedKind?: AccountKind,
): Promise<{
  user: User;
  created: boolean;
}> {
  const email = (profile.email ?? "").toLowerCase().trim();
  const displayName = profile.name?.trim().slice(0, 64) || null;
  const picture = profile.picture?.trim() ?? null;

  const existing = await storage.getUserByEmail(email);
  if (existing) {
    if (existing.accountStatus !== "active") {
      throw Object.assign(new Error("This account is suspended"), { code: "google_suspended" });
    }
    // Fill in blanks from Google without overwriting the user's own choices.
    const patch: { displayName?: string; avatarUrl?: string } = {};
    if (!existing.displayName?.trim() && displayName) patch.displayName = displayName;
    if (!existing.avatarUrl && picture) patch.avatarUrl = picture;
    const user = Object.keys(patch).length
      ? await storage.updateUser(existing.id, patch)
      : existing;
    return { user, created: false };
  }

  const username = await generateUsernameForGoogle(displayName, email);
  const accountKind = requestedKind ?? WAITIMO_ACCOUNT;
  const user = await storage.createUser({
    username,
    email,
    // Marker, not a hash: password sign-in is disabled until they set one.
    password: `oauth_${randomBytes(24).toString("hex")}`,
    displayName: displayName ?? undefined,
    avatarUrl: picture ?? undefined,
    emailVerified: true,
    // Google picks the first handle for them, so allow one change in account settings.
    usernameChangeAllowed: true,
    accountKind,
  });
  // Rocko accounts continue to the workspace step. WaitBase accounts stay on
  // the board and skip onboarding entirely.
  if (accountKind === WAITIMO_ACCOUNT) {
    await storage.upsertOnboardingSession(user.id, {
      status: "active",
      currentStep: "project",
      emailVerificationStatus: "verified",
      displayNameStatus: "complete",
      projectStatus: "not_started",
    });
  }
  void addToProductUpdatesAudience(email, { firstName: displayName }).catch(() => {});
  return { user, created: true };
}

/**
 * Where a returning Google user lands: back into project onboarding when it
 * was never finished, otherwise the app home. Falls back to the legacy
 * `onboardingStep` counter if the onboarding session can't be read.
 */
async function postAuthTarget(user: User): Promise<string> {
  try {
    const session = await buildOnboardingSession(user);
    return session.currentStep === "complete" ? "/workspaces/home" : "/auth/onboarding";
  } catch {
    return (user.onboardingStep ?? 0) >= 5 ? "/workspaces/home" : "/auth/onboarding";
  }
}

type CommunityRow = {
  community: typeof communities.$inferSelect;
  project: typeof projects.$inferSelect;
};

async function loadCommunity(
  communityRef: { workspaceSlug: string; slug: string },
): Promise<CommunityRow | null> {
  const [row] = await db
    .select({ community: communities, project: projects })
    .from(communities)
    .innerJoin(projects, eq(projects.id, communities.projectId))
    .where(
      and(
        eq(projects.slug, communityRef.workspaceSlug),
        eq(communities.slug, communityRef.slug),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function resolveCommunityOrigin(
  communityId: string,
  workspaceSlug: string,
  requested: string | null | undefined,
): Promise<string> {
  const origin = safeOrigin(requested);
  if (origin) {
    const allowed = await communityOrigins(communityId, workspaceSlug);
    if (allowed.has(origin)) return origin;
  }
  return communityBaseUrl(communityId, workspaceSlug);
}

/** Signs a Google identity into one community member account. */
async function signInCommunityMember(
  communityRef: { workspaceSlug: string; slug: string },
  profile: GoogleProfile,
): Promise<{ account: SubscriberAccount; community: CommunityRow } | null> {
  const email = (profile.email ?? "").toLowerCase().trim();
  const name = profile.name?.trim().slice(0, 64) || null;

  const row = await loadCommunity(communityRef);
  if (!row) return null;
  const config = effectiveCommunityConfig(
    normalizeCommunityConfig(row.community.config, row.community.name),
    row.community.launchedAt,
  );
  const directSignupsOpen =
    Boolean(row.community.launchedAt) &&
    communityAllowsDirectSignup(config, {
      launchedAt: row.community.launchedAt,
      stage: row.project.stage,
    });

  const teamUser = await storage.getUserByEmail(email);
  const teamAccess = Boolean(
    teamUser &&
      teamUser.accountStatus === "active" &&
      (await storage.canAccessProject(teamUser.id, row.project.id)).allowed,
  );

  let account = await findMemberAccount(row.community.id, email);
  if (!account || account.status !== "active") {
    const confirmed = await hasConfirmedMembershipInCommunity(row.community.id, email);
    if (teamAccess) {
      // Workspace owners and teammates are members of their own community.
      account = await ensureDirectMemberAccount(row.community.id, email, name);
    } else if (confirmed) {
      account = await ensurePasswordlessMemberAccount(row.community.id, email, name);
    } else if (directSignupsOpen) {
      // Public communities accept a direct signup from the member auth page;
      // Google has already verified the address.
      account = await ensureDirectMemberAccount(row.community.id, email, name);
    } else {
      return null;
    }
  } else if (
    !account.directMember &&
    (teamAccess ||
      (directSignupsOpen &&
        !(await hasWaitlistMembershipInCommunity(row.community.id, email))))
  ) {
    account = await ensureDirectMemberAccount(row.community.id, email, name);
  }
  if (!account || account.status !== "active") return null;

  return { account, community: row };
}

export function registerGoogleAuthRoutes(app: Express): void {
  /** Starts the flow: state + return target are parked in the session. */
  app.get("/api/auth/v2/google", authRateLimiter, (req, res) => {
    if (!isAuthEnabled()) return res.redirect(302, "/auth/unavailable");
    const from = req.query.from === "signup" ? "signup" : "login";
    const flow = req.query.flow === "devbase" || req.query.intent === "devbase" ? "devbase" : "waitimo";
    const requestedKind = isAccountKind(req.query.accountKind)
      ? req.query.accountKind
      : accountKindFromSignupIntent(flow);
    if (!googleAuthConfigured()) {
      return res.redirect(302, authErrorPage(from, "google_unavailable", flow));
    }
    const state = randomBytes(24).toString("hex");
    const next = safeNext(req.query.next);
    const workspaceSlug = String(req.query.workspace ?? "").trim().toLowerCase();
    const communitySlug = String(req.query.community ?? "").trim().toLowerCase();
    const community =
      workspaceSlug && communitySlug
        ? { workspaceSlug, slug: communitySlug }
        : undefined;
    (req.session as unknown as GoogleOAuthSession).googleOAuth = {
      state,
      next,
      from,
      flow,
      accountKind: requestedKind,
      community,
      returnOrigin: community ? safeOrigin(req.query.origin) : null,
    };
    req.session.save((err) => {
      if (err) {
        console.error("[google-auth] failed to save oauth state:", err);
        return res.redirect(302, authErrorPage(from, "google_failed", flow));
      }
      const params = new URLSearchParams({
        client_id: (process.env.GOOGLE_CLIENT_ID ?? "").trim(),
        redirect_uri: googleRedirectUri(req),
        response_type: "code",
        scope: "openid email profile",
        state,
        prompt: "select_account",
      });
      return res.redirect(302, `${GOOGLE_AUTH_URL}?${params.toString()}`);
    });
  });

  /** Google redirects back here with a code (or an error). */
  app.get("/api/auth/v2/google/callback", authRateLimiter, async (req, res) => {
    const session = req.session as unknown as GoogleOAuthSession;
    const stored = session.googleOAuth;
    delete session.googleOAuth;
    const from = stored?.from ?? "login";
    const flow = stored?.flow ?? "waitimo";
    const errorTarget = async (code: string): Promise<string> => {
      if (!stored?.community) return authErrorPage(from, code, flow);
      const fallback = `${workspaceSiteCommunityAuthUrl(
        stored.community.workspaceSlug,
        stored.community.slug,
      )}?error=${encodeURIComponent(code)}`;
      try {
        const row = await loadCommunity(stored.community);
        if (!row) return fallback;
        const origin = await resolveCommunityOrigin(
          row.community.id,
          row.project.slug,
          stored.returnOrigin,
        );
        return `${origin}${publicCommunityAuthPath(row.community.slug)}?error=${encodeURIComponent(code)}`;
      } catch {
        return fallback;
      }
    };

    if (req.query.error) {
      // `access_denied` is the user pressing Cancel on Google's consent screen.
      return res.redirect(302, await errorTarget("google_cancelled"));
    }
    const state = String(req.query.state ?? "");
    if (!state || !stored?.state || state !== stored.state) {
      return res.redirect(302, await errorTarget("google_state"));
    }
    const code = String(req.query.code ?? "");
    if (!code) return res.redirect(302, await errorTarget("google_failed"));

    try {
      const profile = await exchangeGoogleCode(req, code);
      if (profile.email_verified === false) {
        return res.redirect(302, await errorTarget("google_unverified"));
      }
      if (stored?.community) {
        const member = await signInCommunityMember(stored.community, profile);
        if (!member) {
          return res.redirect(302, await errorTarget("google_no_account"));
        }
        const origin = await resolveCommunityOrigin(
          member.community.community.id,
          member.community.project.slug,
          stored.returnOrigin,
        );
        const token = await issueOauthHandoffToken(member.account);
        const params = new URLSearchParams({ token });
        if (stored.next) params.set("next", stored.next);
        return res.redirect(
          302,
          `${origin}/api/communities/${encodeURIComponent(
            member.community.community.slug,
          )}/member/google?${params.toString()}`,
        );
      }
      const { user, created } = await resolveGoogleUser(profile, stored?.accountKind);

      // Product-owned TOTP still guards accounts that enabled it.
      if (user.totpEnabled) {
        const challenge = createLoginChallenge(user, req);
        const nextParam = stored.next ? `&next=${encodeURIComponent(stored.next)}` : "";
        const twoFactorPath = flow === "devbase" ? "/auth/devbase/two-factor" : "/auth/two-factor";
        return res.redirect(302, `${twoFactorPath}?challenge=${challenge.id}${nextParam}`);
      }

      await establishSession(req, user);
      req.user = user as unknown as Express.User;
      audit(req, created ? "google_signup" : "google_login", "Google sign-in");
      checkAndNotifyNewDevice(req, user).catch(() => {});
      void trackUserSession(req, user);

      let target: string;
      if (user.accountKind === DEVBASE_ACCOUNT) {
        target = devbaseAppUrl(stored.next ?? "/home");
      } else if (created) {
        target = "/auth/onboarding";
      } else {
        const waitimoTarget = await postAuthTarget(user);
        target =
          flow === "devbase" && waitimoTarget !== "/auth/onboarding"
            ? devbaseAppUrl(stored.next ?? "/home")
            : stored.next ?? waitimoTarget;
      }
      return res.redirect(302, target);
    } catch (err) {
      const errorCode = (err as { code?: string }).code;
      if (errorCode === "google_suspended") {
        return res.redirect(302, await errorTarget("google_suspended"));
      }
      if (isSignupBlockedError(err)) {
        return res.redirect(302, await errorTarget("google_email_blocked"));
      }
      console.error("[google-auth] callback failed:", err);
      return res.redirect(302, await errorTarget("google_failed"));
    }
  });
}
