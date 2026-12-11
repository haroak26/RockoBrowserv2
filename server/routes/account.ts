/**
 * Provider-independent account routes: profile, session management, TOTP
 * two-factor management and the account-switch verification helpers.
 *
 * The credential/auth routes were removed; these handlers now only serve
 * sessions that already exist.
 */
import type { Express } from "express";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { generateTotpSecret, verifyTotp, buildOtpauthUrl } from "../totp";
import { auditLogs, type User, userRecentPages } from "@shared/schema";
import { registerOnboardingRoutes } from "../onboarding-routes";
import { verifyPasswordForUser, isUsablePasswordHash } from "../password";
import { isAuthEnabled, getAuthAccessReason } from "../auth-gate";
import {
  requireAuth,
  apiRateLimiter,
  audit,
  safeUserPayload,
  getPublicUrl,
  requireSessionAuth,
} from "./helpers";
import {
  getUserStyle,
  getUserStyleBreakdown,
  resetUserStyle,
  submitStyleTest,
  updateUserStyle,
  USER_STYLE_SKILL_ID,
  USER_STYLE_TEST_QUESTIONS,
  userStyleSkill,
} from "../lib/rocko/user-style/service";
import { googleAuthConfigured } from "./google-auth";
import { ensureRecentPagesSchema } from "../lib/account/schema";
import {
  getPendingFirstMemberCelebration,
  markFirstMemberCelebrationSeen,
} from "../lib/milestones";

/** How many visited pages the home dashboard keeps per user. */
const RECENT_PAGES_LIMIT = 12;

export function registerAccountRoutes(app: Express): void {
  // ── Profile ───────────────────────────────────────────────────────────────
  app.get("/api/me", apiRateLimiter, async (req, res) => {
    if (!req.user) return res.status(401).json({ message: "Not authenticated" });
    const fullUser = req.user as User;
    // Refresh session activity
    if (req.sessionID) {
      storage
        .getUserSessionBySessionId(req.sessionID)
        .then((s) => {
          if (s) storage.updateUserSession(s.id, { lastActiveAt: new Date() }).catch(() => {});
        })
        .catch(() => {});
    }
    const firstMemberCelebration = await getPendingFirstMemberCelebration(fullUser.id).catch(
      () => null,
    );
    return res.status(200).json({
      ...safeUserPayload(fullUser),
      hasPassword: isUsablePasswordHash(fullUser.password),
      authProvider: "local",
      onboardingStep: fullUser.onboardingStep ?? 0,
      firstMemberCelebration,
    });
  });

  app.post(
    "/api/me/first-member-celebration/seen",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const parsed = z.object({ projectId: z.string().uuid() }).safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid project" });
      }
      try {
        const user = req.user as User;
        const marked = await markFirstMemberCelebrationSeen(user.id, parsed.data.projectId);
        if (!marked) return res.status(404).json({ message: "Celebration not found" });
        return res.json({ ok: true });
      } catch (error) {
        console.error("[milestones] mark seen failed:", error);
        return res.status(500).json({ message: "Failed to update milestone" });
      }
    },
  );

  app.put("/api/me/ui-preferences", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = z
      .object({ sidebarCollapsed: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid UI preference" });
    }
    try {
      const user = req.user as User;
      const next = {
        ...(user.uiPreferences ?? {}),
        ...parsed.data,
      };
      await storage.updateUser(user.id, { uiPreferences: next });
      return res.json({ uiPreferences: next });
    } catch (error) {
      console.error("[account] UI preferences update failed:", error);
      return res.status(500).json({ message: "Failed to save preferences" });
    }
  });

  // ── Saved skills (shared by chat, projects and routines) ──────────────────
  const skillAttachmentSchema = z.object({
    id: z.string().trim().max(80).optional(),
    name: z.string().trim().min(1).max(200),
    type: z.string().trim().max(120).optional(),
    size: z.number().nonnegative().optional(),
    kind: z.enum(["image", "file"]).optional(),
    url: z.string().url().max(1_000).optional(),
    text: z.string().max(120_000).optional(),
  });
  const skillSchema = z.object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(300).optional(),
    instructions: z.string().trim().min(1).max(2_000),
    enabled: z.boolean().optional(),
    kind: z.enum(["custom", "user_style"]).optional(),
    attachments: z.array(skillAttachmentSchema).max(8).optional(),
    createdAt: z.number().int().nonnegative().optional(),
    updatedAt: z.number().int().nonnegative().optional(),
  });
  const skillsBodySchema = z.object({ skills: z.array(skillSchema).max(20) });

  app.get("/api/me/skills", apiRateLimiter, requireAuth, async (req, res) => {
    const user = req.user as User;
    const skills = [...(user.uiPreferences?.skills ?? [])];
    try {
      const style = await userStyleSkill(user.id);
      if (style && !skills.some((skill) => skill.id === style.id)) {
        skills.push(style);
      }
    } catch {
      // Style learning is separate from the saved skills list.
    }
    return res.json({ skills });
  });

  app.put("/api/me/skills", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = skillsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid skills payload" });
    }
    try {
      const user = req.user as User;
      const now = Date.now();
      const skills = parsed.data.skills
        .filter(
          (skill) =>
            skill.kind !== "user_style" && skill.id !== USER_STYLE_SKILL_ID,
        )
        .map((skill) => ({
          ...skill,
          enabled: skill.enabled !== false,
          createdAt: skill.createdAt ?? now,
          updatedAt: now,
        }));
      const next = {
        ...(user.uiPreferences ?? {}),
        skills,
      };
      await storage.updateUser(user.id, { uiPreferences: next });
      return res.json({ skills });
    } catch (error) {
      console.error("[account] skills update failed:", error);
      return res.status(500).json({ message: "Failed to save skills" });
    }
  });

  const userStyleUpdateSchema = z.object({
    instructions: z.string().max(2_000).optional(),
    enabled: z.boolean().optional(),
    learnEnabled: z.boolean().optional(),
  });
  const userStyleTestSchema = z.object({
    answers: z.array(z.string().max(20_000)).length(5),
  });

  app.get("/api/me/user-style", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const style = await getUserStyle(user.id);
      const breakdown = await getUserStyleBreakdown(user.id).catch(() => null);
      return res.json({ style, breakdown, questions: USER_STYLE_TEST_QUESTIONS });
    } catch (error) {
      console.error("[user-style] load failed:", error);
      return res.status(500).json({ message: "Failed to load your writing style." });
    }
  });

  app.put("/api/me/user-style", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = userStyleUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid style update." });
    }
    try {
      const user = req.user as User;
      const style = await updateUserStyle(user.id, parsed.data);
      return res.json({ style });
    } catch (error) {
      console.error("[user-style] update failed:", error);
      return res.status(500).json({ message: "Failed to save your writing style." });
    }
  });

  app.post(
    "/api/me/user-style/test",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const parsed = userStyleTestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Answer all five questions." });
      }
      try {
        const user = req.user as User;
        const style = await submitStyleTest(user.id, parsed.data.answers);
        const breakdown = await getUserStyleBreakdown(user.id).catch(() => null);
        return res.json({ style, breakdown, questions: USER_STYLE_TEST_QUESTIONS });
      } catch (error) {
        return res.status(400).json({
          message:
            error instanceof Error
              ? error.message
              : "Could not build your style from those answers.",
        });
      }
    },
  );

  app.post(
    "/api/me/user-style/relearn",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        const style = await resetUserStyle(user.id);
        const breakdown = await getUserStyleBreakdown(user.id).catch(() => null);
        return res.json({ style, breakdown, questions: USER_STYLE_TEST_QUESTIONS });
      } catch (error) {
        console.error("[user-style] relearn failed:", error);
        return res.status(500).json({ message: "Failed to reset style learning." });
      }
    },
  );

  app.post(
    "/api/me/user-style/reset",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        const style = await resetUserStyle(user.id);
        const breakdown = await getUserStyleBreakdown(user.id).catch(() => null);
        return res.json({ style, breakdown, questions: USER_STYLE_TEST_QUESTIONS });
      } catch (error) {
        console.error("[user-style] reset failed:", error);
        return res.status(500).json({ message: "Failed to reset your writing style." });
      }
    },
  );

  // ── Audit log ─────────────────────────────────────────────────────────────
  app.get("/api/me/audit", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const requestedPage = Number.parseInt(String(req.query.page ?? "1"), 10);
      const requestedLimit = Number.parseInt(String(req.query.limit ?? "10"), 10);
      const limit = Math.min(Math.max(Number.isFinite(requestedLimit) ? requestedLimit : 10, 1), 50);
      const page = Math.max(Number.isFinite(requestedPage) ? requestedPage : 1, 1);
      const offset = (page - 1) * limit;

      const [totalRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditLogs)
        .where(eq(auditLogs.userId, user.id));
      const total = Number(totalRow?.count ?? 0);

      const entries = await db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          details: auditLogs.details,
          ipAddress: auditLogs.ipAddress,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(eq(auditLogs.userId, user.id))
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit)
        .offset(offset);

      return res.json({
        entries,
        page,
        pageSize: limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[audit] load failed:", error);
      return res.status(500).json({ message: "Failed to load the audit log" });
    }
  });

  // ── Recent pages (in-app visit history) ───────────────────────────────────
  app.get("/api/me/recent-pages", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      await ensureRecentPagesSchema();
      const pages = await db
        .select({
          path: userRecentPages.path,
          label: userRecentPages.label,
          visitedAt: userRecentPages.visitedAt,
        })
        .from(userRecentPages)
        .where(eq(userRecentPages.userId, user.id))
        .orderBy(desc(userRecentPages.visitedAt))
        .limit(RECENT_PAGES_LIMIT);
      return res.json({ pages });
    } catch (error) {
      console.error("[recent-pages] load failed:", error);
      return res.status(500).json({ message: "Failed to load recent pages" });
    }
  });

  app.post("/api/me/recent-pages", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = z
      .object({
        path: z.string().trim().min(1).max(300),
        label: z.string().trim().min(1).max(120),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid page" });
    try {
      const user = req.user as User;
      await ensureRecentPagesSchema();
      await db
        .insert(userRecentPages)
        .values({ userId: user.id, path: parsed.data.path, label: parsed.data.label })
        .onConflictDoUpdate({
          target: [userRecentPages.userId, userRecentPages.path],
          set: { label: parsed.data.label, visitedAt: new Date() },
        });
      // Keep only the newest rows so the table can't grow without bound.
      await db.execute(sql`
        delete from "user_recent_pages"
        where "user_id" = ${user.id}
          and "id" not in (
            select "id" from "user_recent_pages"
            where "user_id" = ${user.id}
            order by "visited_at" desc
            limit ${RECENT_PAGES_LIMIT}
          )
      `);
      return res.json({ ok: true });
    } catch (error) {
      console.error("[recent-pages] save failed:", error);
      return res.status(500).json({ message: "Failed to save recent page" });
    }
  });

  app.get("/api/config", (req, res) => {
    return res.json({
      publicUrl: getPublicUrl(req),
      trackerBaseUrl: getPublicUrl(req),
      authEnabled: isAuthEnabled(),
      authAccessReason: getAuthAccessReason(),
      /** Show the "Continue with Google" button only when configured. */
      googleEnabled: googleAuthConfigured(),
    });
  });

  // ── 2FA management (product-owned TOTP, independent of the provider) ─────
  app.post("/api/me/2fa/totp/setup", apiRateLimiter, requireSessionAuth, async (req, res) => {
    const secret = generateTotpSecret();
    const url = buildOtpauthUrl(secret, "Rocko", (req.user as User).email);
    const qrModule: any = await import("qrcode");
    const qrDataUrl = await qrModule.default.toDataURL(url, { width: 200, margin: 1 });
    return res.status(200).json({ secret, url, qrCode: qrDataUrl });
  });

  app.post("/api/me/2fa/totp/enable", apiRateLimiter, requireSessionAuth, async (req, res) => {
    const body = z.object({ code: z.string().length(6), secret: z.string().min(1) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Invalid code or secret" });
    if (!verifyTotp(body.data.secret, body.data.code)) return res.status(400).json({ message: "Invalid verification code" });
    await storage.updateUser((req.user as User).id, { totpSecret: body.data.secret, totpEnabled: true });
    audit(req, "2fa_enabled", "Two-factor authentication enabled");
    return res.status(200).json({ success: true });
  });

  app.post("/api/me/2fa/totp/disable", apiRateLimiter, requireSessionAuth, async (req, res) => {
    const body = z.object({ password: z.string().min(1) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Password is required" });
    const user = await storage.getUserById((req.user as User).id);
    if (!user) return res.status(404).json({ message: "User not found" });
    if (!(await verifyPasswordForUser(user, body.data.password))) {
      return res.status(400).json({ message: "Incorrect password" });
    }
    await storage.updateUser(user.id, { totpSecret: null, totpEnabled: false });
    audit(req, "2fa_disabled", "Two-factor authentication disabled");
    return res.status(200).json({ success: true });
  });

  app.post("/api/me/2fa/totp/verify", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      if (!user.totpSecret) return res.status(400).json({ message: "TOTP not configured" });
      const body = z.object({ code: z.string().length(6) }).safeParse(req.body);
      if (!body.success) return res.status(400).json({ message: "Invalid verification code" });
      if (!verifyTotp(user.totpSecret, body.data.code)) return res.status(400).json({ message: "Incorrect code" });
      return res.json({ verified: true });
    } catch (err) {
      return res.status(500).json({ message: "Verification failed" });
    }
  });

  // ── Session management ────────────────────────────────────────────────────
  app.get("/api/me/sessions", requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const sessions = await storage.listUserSessions(user.id);
      const safeSessions = sessions.map((s) => ({
        id: s.id,
        browser: s.browser,
        os: s.os,
        device: s.device,
        ipAddress: s.ipAddress,
        location: s.location,
        isCurrent: s.sessionId === req.sessionID,
        lastActiveAt: s.lastActiveAt,
        createdAt: s.createdAt,
      }));
      return res.json({ sessions: safeSessions });
    } catch (err) {
      console.error("[sessions] list failed:", err);
      return res.status(500).json({ message: "Failed to list sessions" });
    }
  });

  app.delete("/api/me/sessions/:id", requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const sessionId = String(req.params.id);
      const allSessions = await storage.listUserSessions(user.id);
      const target = allSessions.find((s) => s.id === sessionId);
      if (!target) return res.status(404).json({ message: "Session not found" });
      if (target.sessionId === req.sessionID) {
        return res.status(400).json({ message: "Cannot revoke your current session. Use sign out instead." });
      }
      await storage.deleteExpressSessionBySid(target.sessionId);
      await storage.deleteUserSession(sessionId);
      return res.json({ success: true });
    } catch (err) {
      console.error("[sessions] revoke failed:", err);
      return res.status(500).json({ message: "Failed to revoke session" });
    }
  });

  app.post("/api/me/sessions/revoke-all", requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const sessions = await storage.listUserSessions(user.id);
      const otherSids = sessions
        .map((s) => s.sessionId)
        .filter((sid): sid is string => Boolean(sid) && sid !== req.sessionID);
      await storage.deleteExpressSessionsBySids(otherSids);
      await storage.deleteUserSessionsByUserId(user.id, req.sessionID);
      return res.json({ success: true, message: "All other sessions revoked" });
    } catch (err) {
      console.error("[sessions] revoke-all failed:", err);
      return res.status(500).json({ message: "Failed to revoke sessions" });
    }
  });

  registerOnboardingRoutes(app, { requireAuth });
}
