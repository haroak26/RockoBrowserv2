import type { Request, Response, NextFunction, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { createHash, randomBytes, randomInt } from "crypto";
import { sendNewDeviceEmail } from "../email";
import type { User } from "@shared/schema";
import { workspaceSlugFromSiteHost } from "@shared/host";
import { storage } from "../storage";

// ─── URL / IP Utilities ───────────────────────────────────────────

function normalizePublicUrl(url: string) {
  return url.replace(/\/+$/, "");
}

function parseAbsoluteUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (!parsed.protocol || !parsed.host) return null;
    return normalizePublicUrl(parsed.toString());
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | string[] | undefined) {
  if (!value) return null;
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw.split(",")[0]?.trim();
  return first || null;
}

export function extractClientIp(req: Request) {
  const candidates = [
    firstHeaderValue(req.headers["cf-connecting-ip"]),
    firstHeaderValue(req.headers["x-real-ip"]),
    firstHeaderValue(req.headers["x-client-ip"]),
    firstHeaderValue(req.headers["x-forwarded-for"]),
    req.socket.remoteAddress ?? null,
  ];
  for (const value of candidates) {
    if (!value) continue;
    const ip = value.replace(/^::ffff:/, "").trim();
    if (!ip || ip.toLowerCase() === "unknown") continue;
    return ip;
  }
  return "";
}

function hostOnly(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

/** Replit preview/dev hosts are ephemeral and never the canonical public URL. */
function isReplitDevHost(value: string): boolean {
  const host = hostOnly(value);
  return (
    host.endsWith(".replit.dev") ||
    host.endsWith(".replit.app") ||
    host.endsWith(".repl.co")
  );
}

export function getPublicUrl(req: Request) {
  const forwardedProto = firstHeaderValue(req.headers["x-forwarded-proto"]);
  const forwardedHost = firstHeaderValue(req.headers["x-forwarded-host"]);
  const allowedProto = ["https", "http"];
  const requestHost = (forwardedHost ?? req.get("host") ?? req.hostname ?? "").trim();
  const requestProto =
    forwardedProto && allowedProto.includes(forwardedProto) ? forwardedProto : req.protocol;
  const requestOrigin = normalizePublicUrl(
    `${requestProto}://${requestHost || req.hostname}`,
  );

  const envPublicUrl = parseAbsoluteUrl(process.env.PUBLIC_URL);
  const replitHost =
    process.env.REPLIT_DEV_DOMAIN ||
    (process.env.REPLIT_DOMAINS ?? "").split(",")[0]?.trim() ||
    "";
  const replitDevUrl = replitHost ? normalizePublicUrl(`https://${hostOnly(replitHost)}`) : null;

  // While developing on a live Replit host, generated links must stay on the
  // host the request actually arrived on. PUBLIC_URL can be a stale Repl host
  // from an older environment, which produces dead links.
  if (isReplitDevHost(requestHost)) return requestOrigin;

  // Workspace sites are canonical for their own pages. The wildcard Worker
  // forwards the original host, so confirmation, referral and sign-in links
  // stay on `<workspace>.askrocko.site` instead of bouncing to the app.
  const siteDomain = (process.env.WORKSPACE_SITE_DOMAIN || "askrocko.site").toLowerCase();
  if (workspaceSlugFromSiteHost(requestHost, siteDomain)) return requestOrigin;

  // Never treat a Replit preview host stored in PUBLIC_URL as canonical.
  if (envPublicUrl && isReplitDevHost(envPublicUrl)) {
    return replitDevUrl ?? requestOrigin;
  }

  if (envPublicUrl) return envPublicUrl;
  if (replitDevUrl) return replitDevUrl;

  const replitDeployedDomain = process.env.REPLIT_DEPLOYMENT_ID && process.env.REPL_SLUG && process.env.REPL_OWNER
    ? `https://${process.env.REPL_SLUG}.${process.env.REPL_OWNER}.repl.co` : null;
  if (replitDeployedDomain) return replitDeployedDomain;
  return requestOrigin;
}


/** Canonical origin for security-sensitive links. Never trusts forged hosts. */
export function getCanonicalPublicUrl(req: Request): string | null {
  const envPublicUrl = parseAbsoluteUrl(process.env.PUBLIC_URL);
  if (envPublicUrl && !isReplitDevHost(envPublicUrl)) return envPublicUrl;
  if (process.env.NODE_ENV === "production") return null;
  return getPublicUrl(req);
}

/**
 * Origin for links that open the standalone auth/onboarding pages.
 *
 * Set AUTH_PUBLIC_URL to the auth deployment (e.g. https://auth.askrocko.com)
 * so reset emails land there directly. Falls back to the canonical app URL
 * for self-hosted installs that serve auth from the main origin.
 */
export function getAuthPublicUrl(req: Request): string | null {
  const configured = parseAbsoluteUrl(process.env.AUTH_PUBLIC_URL);
  if (configured) return configured;
  return getCanonicalPublicUrl(req);
}

// ─── Plan Limit Checker ──────────────────────────────────────────

import { PLAN_LIMITS, type PlanTier, type PlanLimits } from "@shared/schema";

type LimitCheckResult = { allowed: boolean; current: number; limit: number | "unlimited"; message?: string };

/** True when a plan includes a boolean feature such as boards or attachments. */
export function planIncludesFeature(plan: PlanTier, feature: keyof PlanLimits): boolean {
  return PLAN_LIMITS[plan]?.[feature] === true;
}

export function checkPlanLimit(
  plan: PlanTier,
  limitKey: keyof PlanLimits,
  current: number,
): LimitCheckResult {
  const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
  const limit = limits[limitKey];
  if (limit === "unlimited") {
    return { allowed: true, current, limit: "unlimited" };
  }
  if (typeof limit !== "number") {
    return { allowed: true, current, limit: "unlimited" };
  }
  if (current >= limit) {
    return {
      allowed: false,
      current,
      limit,
      message:
        limit === 0
          ? `Your ${limits.label} plan doesn't include this feature. Upgrade to add it.`
          : `Your ${limits.label} plan allows ${limit} ${limitKey}. Upgrade to add more.`,
    };
  }
  return { allowed: true, current, limit };
}

// ─── Auth Helpers ─────────────────────────────────────────────────

export function safeUserPayload(u: User) {
  const {
    password: _p,
    emailVerificationToken: _t,
    emailVerificationExpiry: _e,
    pendingEmailToken: _pt,
    pendingEmailExpiry: _pe,
    passwordResetToken: _prt,
    passwordResetExpiry: _pre,
    totpSecret: _ts,
    sessionVersion: _sv,
    ...rest
  } = u;
  const publicUserId = `usr_${createHash("sha256")
    .update(`${u.id}:${u.createdAt.toISOString()}`)
    .digest("hex")
    .slice(0, 24)}`;
  const { mcpServers: _mcpServers, ...safeUiPreferences } = u.uiPreferences ?? {};
  return {
    ...rest,
    ...(u.uiPreferences ? { uiPreferences: safeUiPreferences } : {}),
    publicUserId,
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  next();
}

/** Account settings must use a browser session, never an API key or OAuth token. */
export function requireSessionAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  if (req.mcpAuthType) {
    return res.status(403).json({ message: "Sign in with a browser session to continue" });
  }
  next();
}

export function requireSubscriber(req: Request, res: Response, next: NextFunction) {
  if (!req.subscriber) {
    return res.status(401).json({ code: "community-auth", message: "Sign in to continue" });
  }
  next();
}

const MAX_UPLOAD_FILE_BYTES = 25 * 1024 * 1024;
const MAX_UPLOAD_REQUEST_BYTES = 50 * 1024 * 1024;
const MAX_UPLOAD_FILES = 12;

const uploadParser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_FILE_BYTES,
    files: MAX_UPLOAD_FILES,
    fields: 20,
    parts: MAX_UPLOAD_FILES + 20,
  },
});

/** One shared bucket for every upload surface, keyed by client IP. */
export const uploadRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many uploads. Please wait a few minutes and try again." },
});

function uploadedBytes(req: Request): number {
  const files = req.files as
    | Express.Multer.File[]
    | Record<string, Express.Multer.File[]>
    | undefined;
  const list = Array.isArray(files)
    ? files
    : files
      ? Object.values(files).flat()
      : [];
  const single = (req as Request & { file?: Express.Multer.File }).file;
  return [...list, ...(single ? [single] : [])].reduce(
    (total, file) => total + (file?.size ?? 0),
    0,
  );
}

function enforceUploadRequestLimit(req: Request, res: Response, next: NextFunction) {
  if (uploadedBytes(req) > MAX_UPLOAD_REQUEST_BYTES) {
    return res.status(413).json({
      message: "That upload is too large. The limit is 25 MB per file and 50 MB per request.",
    });
  }
  next();
}

function guardedUpload(parser: RequestHandler): RequestHandler {
  const chain = [uploadRateLimiter, parser, enforceUploadRequestLimit];
  return (req, res, next) => {
    let index = 0;
    const run = (error?: unknown) => {
      if (error) return next(error);
      const middleware = chain[index++];
      if (!middleware) return next();
      middleware(req, res, run);
    };
    run();
  };
}

/**
 * Every multipart endpoint goes through the shared request-size and rate
 * guard, so a single route can never forget the limits.
 */
export const upload = {
  single: (field: string) => guardedUpload(uploadParser.single(field)),
  array: (field: string, maxCount?: number) =>
    guardedUpload(uploadParser.array(field, maxCount)),
};

/**
 * Multer errors carry no `status`, so they used to fall through the generic 5xx
 * handler and surface as an opaque "Internal Server Error". Map them to a 4xx
 * with a message the client can show.
 */
export function multerErrorMessage(err: multer.MulterError): string {
  switch (err.code) {
    case "LIMIT_FILE_SIZE":
      return "That file is too large. The limit is 25 MB per file.";
    case "LIMIT_FILE_COUNT":
      return "Too many files in one upload.";
    case "LIMIT_UNEXPECTED_FILE":
      return "Unexpected file field in upload.";
    default:
      return err.message || "File upload failed.";
  }
}

// ─── Rate Limiters ────────────────────────────────────────────────

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  // The workspace UI polls status every ~2s while it provisions, then opens
  // files, shell tickets and diffs in bursts. A 60/min ceiling throttled
  // legitimate work (a 429 surfaced as "the shell could not start"), so keep
  // the bucket generous while still bounding abuse.
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

export const publicRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

export const publicStrictRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

// ─── Login Challenge ──────────────────────────────────────────────

export type LoginChallenge = {
  id: string;
  userId: string;
  email: string;
  code: string;
  token: string;
  expiresAt: number;
  verifiedAt?: number;
  /** Browser session that started the sign-in. */
  sessionId: string;
};

const loginChallenges = new Map<string, LoginChallenge>();

export function createLoginChallenge(user: User, req: Request): LoginChallenge {
  const id = randomBytes(16).toString("hex");
  const token = randomBytes(24).toString("hex");
  const code = String(randomInt(100000, 1000000));
  const challenge: LoginChallenge = {
    id, userId: user.id, email: user.email, code, token,
    expiresAt: Date.now() + 10 * 60 * 1000,
    sessionId: req.sessionID ?? "",
  };
  loginChallenges.set(id, challenge);
  if (req.session) req.session.loginChallengeId = id;
  return challenge;
}

/**
 * A challenge is only valid in the browser session that started it. The
 * challenge id alone must never be enough to finish someone else's sign-in.
 */
export function getActiveChallenge(
  challengeId: string,
  req?: Request,
): LoginChallenge | null {
  const challenge = loginChallenges.get(challengeId);
  if (!challenge) return null;
  if (challenge.expiresAt < Date.now()) {
    loginChallenges.delete(challengeId);
    return null;
  }
  if (req && challenge.sessionId && req.sessionID && challenge.sessionId !== req.sessionID) {
    return null;
  }
  return challenge;
}

/** The email link carries a high-entropy token, so it may rebind a new browser. */
export function bindLoginChallengeToSession(challenge: LoginChallenge, req: Request): void {
  challenge.sessionId = req.sessionID ?? challenge.sessionId;
  if (req.session) req.session.loginChallengeId = challenge.id;
}

/** A challenge is single-use, whether it was verified or replaced. */
export function deleteLoginChallenge(challengeId: string): void {
  loginChallenges.delete(challengeId);
}

setInterval(() => {
  const now = Date.now();
  loginChallenges.forEach((challenge, id) => {
    if (challenge.expiresAt < now) loginChallenges.delete(id);
  });
}, 60_000).unref();

// ─── Device Detection ─────────────────────────────────────────────

const knownDevices = new Map<string, Set<string>>();

export function parseUserAgent(ua: string): { browser: string; os: string; device: string } {
  let browser = "Unknown browser";
  let os = "Unknown OS";
  let device = "Desktop";

  if (ua.includes("Edg")) browser = "Edge";
  else if (ua.includes("Chrome")) browser = "Chrome";
  else if (ua.includes("Safari") && !ua.includes("Chrome")) browser = "Safari";
  else if (ua.includes("Firefox")) browser = "Firefox";
  else if (ua.includes("OPR") || ua.includes("Opera")) browser = "Opera";
  else if (ua.includes("MSIE") || ua.includes("Trident")) browser = "Internet Explorer";

  if (ua.includes("Windows NT")) os = "Windows";
  else if (ua.includes("Mac OS X")) os = "macOS";
  else if (ua.includes("Linux") && !ua.includes("Android")) os = "Linux";
  else if (ua.includes("Android")) os = "Android";
  else if (ua.includes("iPhone") || ua.includes("iPad")) os = "iOS";
  else if (ua.includes("CrOS")) os = "ChromeOS";

  if (ua.includes("iPhone")) device = "iPhone";
  else if (ua.includes("iPad")) device = "iPad";
  else if (ua.includes("Android") && ua.includes("Mobile")) device = "Phone";
  else if (ua.includes("Android")) device = "Tablet";
  else if (ua.includes("Mobile")) device = "Phone";

  return { browser, os, device };
}

function isKnownDevice(userId: string, deviceFingerprint: string): boolean {
  const devices = knownDevices.get(userId);
  if (!devices) return false;
  return devices.has(deviceFingerprint);
}

function markDeviceKnown(userId: string, deviceFingerprint: string): void {
  let devices = knownDevices.get(userId);
  if (!devices) {
    devices = new Set();
    knownDevices.set(userId, devices);
  }
  devices.add(deviceFingerprint);
}

export async function checkAndNotifyNewDevice(req: Request, user: User): Promise<void> {
  try {
    const ua = req.headers["user-agent"] || "";
    const ip = req.ip || req.socket.remoteAddress || "Unknown";
    const fingerprint = `${ua}|${ip}`;
    if (isKnownDevice(user.id, fingerprint)) return;
    const { browser, os } = parseUserAgent(ua);
    const baseUrl = getPublicUrl(req);
    const hostname = baseUrl.replace(/^https?:\/\//, "").split(".").slice(-2).join(".") || "Unknown";
    const location = `${hostname} (${ip})`;
    await sendNewDeviceEmail(user.email, user.displayName || user.email, {
      browser, os, ip, location,
      time: new Date().toLocaleString("en-US", { dateStyle: "full", timeStyle: "short" }),
    });
    markDeviceKnown(user.id, fingerprint);
  } catch (err) {
    console.error("[device] new device check failed:", err);
  }
}

export async function trackUserSession(req: Request, user: User): Promise<void> {
  try {
    const ua = req.headers["user-agent"] || "";
    const ip = extractClientIp(req) || req.socket.remoteAddress || "Unknown";
    const { browser, os, device } = parseUserAgent(ua);
    const sessionId = req.sessionID;
    if (!sessionId) return;
    const existing = await storage.getUserSessionBySessionId(sessionId);
    if (existing) {
      await storage.updateUserSession(existing.id, { lastActiveAt: new Date(), isCurrent: true });
      return;
    }
    const baseUrl = getPublicUrl(req);
    const hostname = baseUrl.replace(/^https?:\/\//, "").split(".").slice(-2).join(".") || "Unknown";
    const location = `${hostname}`;
    await storage.createUserSession(user.id, {
      sessionId,
      userAgent: ua.slice(0, 500),
      browser,
      os,
      device,
      ipAddress: ip,
      location,
    });
  } catch (err) {
    console.error("[session] track user session failed:", err);
  }
}

// ─── Verification Attempt Tracking ────────────────────────────────

const verificationAttempts = new Map<string, { attempts: number; lastAttempt: number }>();
const MAX_VERIFICATION_ATTEMPTS = 5;

export function trackVerificationAttempt(email: string): boolean {
  const normalized = email.toLowerCase();
  const entry = verificationAttempts.get(normalized);
  const now = Date.now();
  if (!entry) {
    verificationAttempts.set(normalized, { attempts: 1, lastAttempt: now });
    return true;
  }
  if (entry.attempts >= MAX_VERIFICATION_ATTEMPTS) return false;
  entry.attempts += 1;
  entry.lastAttempt = now;
  return true;
}

export function clearVerificationAttempts(email: string) {
  verificationAttempts.delete(email.toLowerCase());
}

setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  verificationAttempts.forEach((v, k) => { if (v.lastAttempt < cutoff) verificationAttempts.delete(k); });
}, 60_000).unref();

// ─── Audit ────────────────────────────────────────────────────────

export function audit(req: Request, action: string, details?: string) {
  const user = (req as any).user;
  if (!user) return;
  storage.createAuditLog(user.id, action, details, extractClientIp(req)).catch(() => {});
}
