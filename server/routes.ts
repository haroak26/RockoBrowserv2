import type { Express, Request, Response, NextFunction } from "express";
import type { Server } from "http";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { storage } from "./storage";
import { db } from "./db";
import { EXPECTED_SCHEMA_VERSION, getSchemaVersion } from "./lib/schema-version";
import { sharedRateLimitStore } from "./lib/rate-limit-store";
import { sql, eq, and } from "drizzle-orm";
import { z } from "zod";
import { generateTotpSecret, verifyTotp, buildOtpauthUrl } from "./totp";
import { registerAccountRoutes } from "./routes/account";
import { registerChatRoutes } from "./routes/chat";
import { registerOnnxRuntimeRoutes } from "./routes/onnx-runtime";
import { registerRockoChatRoutes } from "./routes/rocko-chats";
import { registerAccountOverviewRoutes } from "./routes/account-overview";
import { registerRockoFileRoutes } from "./routes/rocko-files";
import { registerComputerStream } from "./lib/rocko/computer/stream";
import { registerBrowserStream } from "./lib/rocko/browser/stream";
import { registerRockoBrowserRoutes } from "./routes/rocko-browser";
import { registerCodeTerminalStream } from "./lib/rocko-code/terminal-stream";
import { registerRockoCodeRoutes } from "./routes/rocko-code";
import { ensureRockoCodeSchema } from "./lib/rocko-code/schema";
import { registerAccountKindRoutes } from "./routes/account-kind";
import { ensureAbuseSchema, purgeExpiredAccountDeletionHolds } from "./lib/account/abuse";
import { ensureNewsletterAccountSchema } from "./lib/newsletter/account";
import { registerAuthV2Routes } from "./routes/auth-v2";
import { registerAccessRoutes } from "./routes/access";
import { registerGoogleAuthRoutes } from "./routes/google-auth";
import { registerObjectRoutes } from "./routes/objects";
import { registerRemainingRoutes } from "./routes/remaining";
import { registerStatusRoutes } from "./routes/status";
import { registerContactRoutes } from "./routes/contact";
import { registerInternalRoutes } from "./routes/internal";
import { registerWaitlistRoutes } from "./routes/waitlists";
import { registerMemberRoutes } from "./routes/member";
import { registerCommunityRoutes } from "./routes/communities";
import { registerBoardRoutes } from "./routes/boards";
import { registerCommunityInsightRoutes } from "./routes/community-insights";
import { registerFeedbackV2Routes } from "./routes/feedback-v2";
import { registerApiV1Routes } from "./routes/api-v1";
import { registerApiKeyRoutes } from "./routes/api-keys";
import { registerRewardRoutes } from "./routes/rewards";
import { registerCustomDomainRoutes } from "./routes/custom-domains";
import { registerNotificationRoutes } from "./routes/notifications";
import { registerWidgetRoutes } from "./routes/widgets";
import { registerAudienceRoutes } from "./routes/audience";
import { registerBroadcastRoutes } from "./routes/broadcasts";
import { registerFeaturedRoutes } from "./routes/featured";
import { registerNewsletterRoutes } from "./routes/newsletter";
import { registerMcpRoutes } from "./routes/mcp";
import { registerIntegrationRoutes } from "./routes/integrations";
import { registerRoutineRoutes } from "./routes/routines";
import { registerOAuthRoutes } from "./routes/oauth";
import { ensureAudienceSchema } from "./lib/audience/schema";
import { ensureBroadcastSchema } from "./lib/broadcast/schema";
import { ensureFeaturedSchema } from "./lib/featured/schema";
import { ensureWidgetSchema } from "./lib/widgets/schema";
import { ensureWaitlistSchema } from "./lib/waitlist/schema";
import { recalculateRewardedWaitlistPositions } from "./lib/waitlist-queue";
import { ensureMemberSchema } from "./lib/member/schema";
import {
  ensureProjectBrandSchema,
  ensureProjectFirstMemberSchema,
  ensureProjectRewardsSchema,
  ensureProjectStageSchema,
} from "./lib/project/schema";
import { ensureNotificationsSchema } from "./lib/notifications";
import { ensureRockoChatsSchema } from "./lib/rocko/schema";
import { ensureRockoCoreSchema } from "./lib/rocko/core-schema";
import { pruneOrphanedProjects } from "./lib/project-slug";
import {
  ensureAccountKindSchema,
  ensureUserSessionVersionSchema,
  ensureUserUiPreferencesSchema,
  ensureUsernameChangeSchema,
} from "./lib/account/schema";
import { createHash } from "crypto";
import {
  signupSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  updateProfileSchema,
  changePasswordSchema,
  deleteAccountSchema,
  createProjectSchema,
  updateProjectSchema,
  PLAN_LIMITS,
  type PlanTier,
  type User,
  users,
  forgotPasswordSchema,
  resetPasswordSchema,
  onboardingStepSchema,
} from "@shared/schema";

function safeUserPayload(u: User) {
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
  return { ...rest, publicUserId };
}


function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

export function normalizePublicUrl(url: string) {
  return url.replace(/\/+$/, "");
}

export function parseAbsoluteUrl(value: string | undefined) {
  if (!value) return null;

  try {
    const parsed = new URL(value);
    if (!parsed.protocol || !parsed.host) return null;
    return normalizePublicUrl(parsed.toString());
  } catch {
    return null;
  }
}

export function firstHeaderValue(value: string | string[] | undefined) {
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


export function getPublicUrl(req: Request) {
  const envPublicUrl = parseAbsoluteUrl(process.env.PUBLIC_URL);
  if (envPublicUrl) return envPublicUrl;
  return normalizePublicUrl(`${req.protocol}://${req.hostname}`);
}



export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  const authRateLimiter = rateLimit({
    store: sharedRateLimitStore("auth"),
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again later." },
  });

  const apiRateLimiter = rateLimit({
    store: sharedRateLimitStore("api"),
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again later." },
  });

  const publicRateLimiter = rateLimit({
    store: sharedRateLimitStore("public"),
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again later." },
  });

  const publicStrictRateLimiter = rateLimit({
    store: sharedRateLimitStore("public-strict"),
    windowMs: 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again later." },
  });

  // ── Verification attempt tracking (in-memory) ───────────────────────────
  const verificationAttempts = new Map<string, { attempts: number; lastAttempt: number }>();
  const MAX_VERIFICATION_ATTEMPTS = 5;

  function trackVerificationAttempt(email: string): boolean {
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

  function clearVerificationAttempts(email: string) {
    verificationAttempts.delete(email.toLowerCase());
  }

  setInterval(() => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    verificationAttempts.forEach((v, k) => { if (v.lastAttempt < cutoff) verificationAttempts.delete(k); });
  }, 60_000).unref();

  // ── Health Check ──────────────────────────────────────────────────────
  app.get("/api/health", async (_req, res) => {
    try {
      await db.execute(sql`SELECT 1`);
      res.status(200).json({
        status: "ok",
        db: true,
        schemaVersion: await getSchemaVersion(),
        expectedSchemaVersion: EXPECTED_SCHEMA_VERSION,
      });
    } catch (e) {
      console.error("[health] db check failed:", e);
      res.status(503).json({ status: "degraded", db: false });
    }
  });

  // Runtime schema guards below are no-ops in production (see
  // server/lib/schema-version.ts). They remain for local development and
  // tests, where a fresh database is created on demand.

  // Guard against drifted databases that missed the workspace brand migration;
  // onboarding must never lose the tagline/description fields silently.
  await ensureProjectBrandSchema().catch((err) =>
    console.error("[startup] project brand schema guard failed:", err),
  );
  await ensureProjectRewardsSchema().catch((err) =>
    console.error("[startup] project rewards schema guard failed:", err),
  );
  await ensureProjectStageSchema().catch((err) =>
    console.error("[startup] project stage schema guard failed:", err),
  );
  // The member-facing guards below assume the 0096 table names. Make sure the
  // rename guards run first so a drifted database never gets queried through a
  // freshly created, empty `members` table.
  await ensureWaitlistSchema().catch((err) =>
    console.error("[startup] waitlist schema guard failed:", err),
  );
  // Rewards may already be live before this deploy. Re-rank those queues once
  // so persisted positions match the boosts members have earned.
  await recalculateRewardedWaitlistPositions().catch((err) =>
    console.error("[startup] reward queue recalculation failed:", err),
  );
  await ensureMemberSchema().catch((err) =>
    console.error("[startup] member schema guard failed:", err),
  );
  await ensureProjectFirstMemberSchema().catch((err) =>
    console.error("[startup] first member schema guard failed:", err),
  );
  await ensureNotificationsSchema().catch((err) =>
    console.error("[startup] notifications schema guard failed:", err),
  );
  await ensureRockoChatsSchema().catch((err) =>
    console.error("[startup] Rocko chat schema guard failed:", err),
  );
  await ensureWidgetSchema().catch((err) =>
    console.error("[startup] widget schema guard failed:", err),
  );
  await ensureUserSessionVersionSchema().catch((err) =>
    console.error("[startup] user session schema guard failed:", err),
  );
  await ensureUsernameChangeSchema().catch((err) =>
    console.error("[startup] username change schema guard failed:", err),
  );
  await ensureAccountKindSchema().catch((err) =>
    console.error("[startup] account kind schema guard failed:", err),
  );
  await ensureUserUiPreferencesSchema().catch((err) =>
    console.error("[startup] user UI preferences schema guard failed:", err),
  );
  await ensureNewsletterAccountSchema().catch((err) =>
    console.error("[startup] newsletter account schema guard failed:", err),
  );
  await ensureAbuseSchema().catch((err) =>
    console.error("[startup] abuse schema guard failed:", err),
  );
  await purgeExpiredAccountDeletionHolds().catch((err) =>
    console.error("[startup] expired deletion hold cleanup failed:", err),
  );
  const holdSweep = setInterval(() => {
    void purgeExpiredAccountDeletionHolds().catch((err) =>
      console.error("[abuse] expired deletion hold cleanup failed:", err),
    );
  }, 6 * 60 * 60 * 1000);
  holdSweep.unref?.();
  await ensureAudienceSchema().catch((err) =>
    console.error("[startup] audience schema guard failed:", err),
  );
  await ensureBroadcastSchema().catch((err) =>
    console.error("[startup] broadcast schema guard failed:", err),
  );
  await ensureFeaturedSchema().catch((err) =>
    console.error("[startup] featured schema guard failed:", err),
  );
  await ensureRockoCoreSchema().catch((err) =>
    console.error("[startup] Rocko core schema guard failed:", err),
  );
  await ensureRockoCodeSchema().catch((err) =>
    console.error("[startup] Rocko Code schema guard failed:", err),
  );
  // Legacy account deletions could leave projects behind. They are invisible
  // but still reserve slugs, site hosts and email addresses.
  await pruneOrphanedProjects().catch((err) =>
    console.error("[startup] orphaned project cleanup failed:", err),
  );

  registerAccountRoutes(app); // provider-independent account, sessions, TOTP
  registerChatRoutes(app); // Rocko, the Liquid AI assistant on /chat
  registerOnnxRuntimeRoutes(app); // ONNX runtime WASM for in-browser LFM3
  registerRockoChatRoutes(app); // Signed-in Rocko chat history
  registerAccountOverviewRoutes(app); // Account overview dashboard
  registerRockoFileRoutes(app); // Rocko workspace file preview/edit
  registerRockoCodeRoutes(app); // Rocko Code + opencode sandbox proxy
  registerCodeTerminalStream(httpServer); // Rocko Code interactive shell
  registerComputerStream(httpServer); // same-origin noVNC WebSocket proxy
  registerBrowserStream(httpServer); // Rocko Browser noVNC proxy
  registerRockoBrowserRoutes(app); // Rocko Browser session + snapshots
  registerAccountKindRoutes(app); // one-way WaitBase → Rocko upgrade
  registerAccessRoutes(app); // code-first access at /api/access/redeem
  registerAuthV2Routes(app); // in-house credentials at /api/auth/v2/*
  registerGoogleAuthRoutes(app); // Google OAuth sign-in and sign-up
  registerObjectRoutes(app);
  registerRemainingRoutes(app);
  registerStatusRoutes(app);
  registerContactRoutes(app);
  registerInternalRoutes(app);
  registerWaitlistRoutes(app);
  registerMemberRoutes(app);
  registerCommunityRoutes(app);
  registerBoardRoutes(app);
  registerCommunityInsightRoutes(app);
  registerFeedbackV2Routes(app);
  registerApiV1Routes(app);
  registerApiKeyRoutes(app);
  registerRewardRoutes(app);
  registerCustomDomainRoutes(app);
  registerNotificationRoutes(app);
  registerWidgetRoutes(app);
  registerAudienceRoutes(app);
  registerBroadcastRoutes(app);
  registerFeaturedRoutes(app);
  registerNewsletterRoutes(app);
  registerMcpRoutes(app);
  registerIntegrationRoutes(app);
  registerRoutineRoutes(app);
  registerOAuthRoutes(app);
  return httpServer;
}
