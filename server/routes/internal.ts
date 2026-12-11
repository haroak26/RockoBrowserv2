import type { Express, Request, Response } from "express";
import { z } from "zod";
import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { rateLimit } from "express-rate-limit";
import { db } from "../db";
import { storage } from "../storage";
import {
  ACCOUNT_STATUSES,
  accessCodes,
  auditLogs,
  users,
  projectMembers,
  projects,
  type PlatformAdmin,
  type User,
} from "@shared/schema";
import { hashPassword } from "../password";
import { ensureAccessCodeSchema, generateAccessCode, normalizeAccessCode } from "../lib/access-codes";
import { uploadBlob } from "../blob-storage";
import { sendWelcomeEmail } from "../email";
import { generateUniqueProjectSlug } from "../lib/project-slug";
import { getAdminAccount, isAdminUserId, listAdminSignIns, requireStaff, revokeOtherAdminSessions } from "../staff";
import { audit, safeUserPayload, upload } from "./helpers";

// Internal ops API. Mounted under /api/internal; every route is gated by
// requireStaff, which re-checks the singleton admin row and the session's
// verified flag on every request, and enforces the idle timeout.

const internalRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

const uuidSchema = z.string().uuid();

function staffId(req: Request): string {
  return (req.user as User).id;
}

type InternalUserDto = ReturnType<typeof toInternalUserDto>;

function toInternalUserDto(user: User) {
  const safe = safeUserPayload(user);
  return {
    id: safe.id,
    publicId: safe.publicId,
    username: safe.username,
    email: safe.email,
    displayName: safe.displayName,
    avatarUrl: safe.avatarUrl,
    createdAt: safe.createdAt,
    emailVerified: safe.emailVerified,
    onboardingStep: safe.onboardingStep,
    lastProjectId: safe.lastProjectId,
    accountStatus: safe.accountStatus,
    accountStatusReason: safe.accountStatusReason,
    accountStatusChangedAt: safe.accountStatusChangedAt,
  };
}

async function projectsFor(userIds: string[]) {
  if (userIds.length === 0) return new Map<string, { id: string; name: string; slug: string }[]>();
  const rows = await db
    .select({ id: projects.id, ownerId: projects.ownerId, name: projects.name, slug: projects.slug })
    .from(projects)
    .where(inArray(projects.ownerId, userIds));
  const map = new Map<string, { id: string; name: string; slug: string }[]>();
  for (const row of rows) {
    const list = map.get(row.ownerId) ?? [];
    list.push({ id: row.id, name: row.name, slug: row.slug });
    map.set(row.ownerId, list);
  }
  return map;
}

async function revokeAllSessions(userId: string): Promise<void> {
  const sessions = await storage.listUserSessions(userId);
  const sids = sessions.map((s) => s.sessionId).filter((sid): sid is string => Boolean(sid));
  await storage.deleteExpressSessionsBySids(sids);
  await storage.deleteUserSessionsByUserId(userId);
}

export function registerInternalRoutes(app: Express): void {
  // ── Session probe ─────────────────────────────────────────────────────────
  app.get("/api/internal/session", internalRateLimiter, requireStaff, async (req, res) => {
    const admin = (req as Request & { admin?: PlatformAdmin }).admin;
    const user = req.user as User;
    return res.json({
      admin: {
        email: admin?.email ?? null,
        label: admin?.label ?? null,
        lastLoginAt: admin?.lastLoginAt ?? null,
        lastVerifiedAt: admin?.lastVerifiedAt ?? null,
      },
      user: toInternalUserDto(user),
    });
  });

  // ── Overview ──────────────────────────────────────────────────────────────
  app.get("/api/internal/overview", internalRateLimiter, requireStaff, async (_req, res) => {
    try {
      const admin = await getAdminAccount();
      const excludeAdmin = admin?.userId ? ne(users.id, admin.userId) : undefined;
      const [counts] = await db.select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`count(*) filter (where ${users.accountStatus} = 'active')::int`,
        paused: sql<number>`count(*) filter (where ${users.accountStatus} = 'paused')::int`,
        banned: sql<number>`count(*) filter (where ${users.accountStatus} = 'banned')::int`,
        verified: sql<number>`count(*) filter (where ${users.emailVerified})::int`,
        newLast7Days: sql<number>`count(*) filter (where ${users.createdAt} >= now() - interval '7 days')::int`,
      }).from(users).where(excludeAdmin);

      const [projectCount] = await db.select({
        total: sql<number>`count(*)::int`,
      }).from(projects);

      const recentUsers = await db.select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
        accountStatus: users.accountStatus,
      }).from(users).where(excludeAdmin).orderBy(desc(users.createdAt)).limit(6);

      return res.json({
        users: counts,
        projects: projectCount,
        recentUsers,
      });
    } catch (err) {
      console.error("[internal/overview]", err);
      return res.status(500).json({ message: "Failed to load overview" });
    }
  });

  // ── Users ─────────────────────────────────────────────────────────────────
  app.get("/api/internal/users", internalRateLimiter, requireStaff, async (req, res) => {
    try {
      const query = z.object({
        query: z.string().trim().max(200).optional(),
        status: z.enum(ACCOUNT_STATUSES).optional(),
        page: z.coerce.number().int().min(1).max(10_000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }).safeParse(req.query);
      if (!query.success) return res.status(400).json({ message: "Invalid query" });

      const page = query.data.page ?? 1;
      const limit = query.data.limit ?? 25;
      const offset = (page - 1) * limit;

      const admin = await getAdminAccount();
      const conditions = [];
      if (admin?.userId) conditions.push(ne(users.id, admin.userId));
      if (query.data.status) conditions.push(eq(users.accountStatus, query.data.status));
      if (query.data.query) {
        const pattern = `%${query.data.query.replace(/[%_]/g, (m) => `\\${m}`)}%`;
        conditions.push(or(
          ilike(users.email, pattern),
          ilike(users.username, pattern),
          ilike(users.displayName, pattern),
        ));
      }
      const where = conditions.length > 0 ? and(...conditions) : undefined;

      const [totalRow] = await db.select({ count: sql<number>`count(*)::int` }).from(users).where(where);
      const rows = await db.select().from(users).where(where)
        .orderBy(desc(users.createdAt)).limit(limit).offset(offset);

      const ids = rows.map((row) => row.id);
      const projectMap = await projectsFor(ids);

      return res.json({
        users: rows.map((row) => ({
          ...toInternalUserDto(row),
          projects: projectMap.get(row.id) ?? [],
        })),
        total: totalRow?.count ?? 0,
        page,
        limit,
      });
    } catch (err) {
      console.error("[internal/users]", err);
      return res.status(500).json({ message: "Failed to load users" });
    }
  });

  app.get("/api/internal/users/:id", internalRateLimiter, requireStaff, async (req, res) => {
    const id = uuidSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ message: "Not found" });
    try {
      const user = await storage.getUserById(id.data);
      if (!user || (await isAdminUserId(user.id))) return res.status(404).json({ message: "User not found" });

      const [userProjects, sessions] = await Promise.all([
        storage.listProjects(user.id),
        storage.listUserSessions(user.id),
      ]);

      return res.json({
        user: { ...toInternalUserDto(user), isStaff: false },
        projects: userProjects.map((w) => ({ id: w.id, name: w.name, slug: w.slug, role: w.role })),
        sessions: sessions.map((s) => ({
          id: s.id,
          browser: s.browser,
          os: s.os,
          device: s.device,
          ipAddress: s.ipAddress,
          location: s.location,
          lastActiveAt: s.lastActiveAt,
          createdAt: s.createdAt,
        })),
      });
    } catch (err) {
      console.error("[internal/users/:id]", err);
      return res.status(500).json({ message: "Failed to load user" });
    }
  });

  // ── Create user ───────────────────────────────────────────────────────────
  app.post("/api/internal/users", internalRateLimiter, requireStaff, upload.single("avatar"), async (req, res) => {
    try {
      const parsed = z.object({
        email: z.string().email("Invalid email address"),
        password: z.string().min(8, "Password must be at least 8 characters").max(200),
        displayName: z.string().trim().max(100).optional(),
        projectName: z.string().trim().max(100).optional(),
        sendWelcome: z.enum(["true", "false"]).optional(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

      const email = parsed.data.email.toLowerCase().trim();
      const existing = await storage.getUserByEmail(email);
      if (existing) return res.status(409).json({ message: "An account with this email already exists" });

      const displayName = parsed.data.displayName?.trim() || undefined;
      const projectName = parsed.data.projectName?.trim() || undefined;

      const baseUsername = email.split("@")[0].replace(/[^a-z0-9]/g, "").slice(0, 24) || "user";
      let username = `${baseUsername}_${Date.now().toString(36)}`;
      let counter = 1;
      while (await storage.getUserByUsername(username)) {
        username = `${baseUsername}_${Date.now().toString(36)}_${counter}`.slice(0, 32);
        counter += 1;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      let user = await storage.createUser({
        username,
        email,
        password: passwordHash,
        displayName,
        emailVerified: true,
        onboardingStep: 0,
      });

      if (req.file) {
        const ext = (req.file.originalname.match(/\.[a-z0-9]+$/i)?.[0] || ".png").toLowerCase();
        const pathname = `avatars/${user.id.replace(/[^a-f0-9-]/gi, "")}-${Date.now()}${ext}`;
        const { url } = await uploadBlob({ pathname, body: req.file.buffer, contentType: req.file.mimetype });
        user = await storage.updateUser(user.id, { avatarUrl: url });
      }

      if (projectName) {
        const project = await storage.createProject(user.id, {
          name: projectName,
          slug: await generateUniqueProjectSlug(projectName),
        });
        user = await storage.updateUser(user.id, { lastProjectId: project.id, onboardingStep: 5 });
        await storage.upsertOnboardingSession(user.id, {
          status: "complete",
          currentStep: "complete",
          emailVerificationStatus: "verified",
          displayNameStatus: displayName ? "complete" : "not_started",
          projectStatus: "complete",
          projectId: project.id,
          projectName: project.name,
          completedAt: new Date(),
        });
      }

      if (parsed.data.sendWelcome === "true") {
        sendWelcomeEmail(user.email, user.displayName || user.email, projectName ? { projectName } : undefined)
          .catch((err) => console.error("[internal] welcome email failed:", err));
      }

      audit(req, "internal.user.create", `Created user ${email}${projectName ? ` with project "${projectName}"` : ""}`);

      return res.status(201).json({ user: toInternalUserDto(user) });
    } catch (err) {
      console.error("[internal/users/create]", err);
      return res.status(500).json({ message: "Failed to create user" });
    }
  });

  // ── Account status ────────────────────────────────────────────────────────
  app.patch("/api/internal/users/:id/status", internalRateLimiter, requireStaff, async (req, res) => {
    const id = uuidSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ message: "Not found" });
    const body = z.object({
      status: z.enum(ACCOUNT_STATUSES),
      reason: z.string().trim().max(280).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Invalid status" });

    if (id.data === staffId(req)) {
      return res.status(400).json({ message: "You cannot change your own account status." });
    }
    try {
      const target = await storage.getUserById(id.data);
      if (!target) return res.status(404).json({ message: "User not found" });
      if (await isAdminUserId(target.id)) {
        return res.status(400).json({ message: "This account is managed by the system." });
      }

      const updated = await storage.updateUser(target.id, {
        accountStatus: body.data.status,
        accountStatusReason: body.data.reason?.trim() || null,
        accountStatusChangedAt: new Date(),
      });
      if (body.data.status !== "active") {
        await revokeAllSessions(target.id);
      }
      audit(req, "internal.user.status", `Set ${target.email} to ${body.data.status}${body.data.reason ? ` (${body.data.reason})` : ""}`);
      return res.json({ user: toInternalUserDto(updated) });
    } catch (err) {
      console.error("[internal/users/status]", err);
      return res.status(500).json({ message: "Failed to update account status" });
    }
  });

  // ── Sessions ──────────────────────────────────────────────────────────────
  app.post("/api/internal/users/:id/sessions/revoke", internalRateLimiter, requireStaff, async (req, res) => {
    const id = uuidSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ message: "Not found" });
    try {
      const target = await storage.getUserById(id.data);
      if (!target) return res.status(404).json({ message: "User not found" });
      await revokeAllSessions(target.id);
      audit(req, "internal.user.sessions", `Revoked all sessions for ${target.email}`);
      return res.json({ success: true });
    } catch (err) {
      console.error("[internal/users/sessions]", err);
      return res.status(500).json({ message: "Failed to revoke sessions" });
    }
  });

  // ── Projects ────────────────────────────────────────────────────────────
  app.get("/api/internal/projects", internalRateLimiter, requireStaff, async (req, res) => {
    try {
      const query = z.object({
        query: z.string().trim().max(200).optional(),
        page: z.coerce.number().int().min(1).max(10_000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }).safeParse(req.query);
      if (!query.success) return res.status(400).json({ message: "Invalid query" });

      const page = query.data.page ?? 1;
      const limit = query.data.limit ?? 25;
      const offset = (page - 1) * limit;

      let where: ReturnType<typeof or> | undefined;
      if (query.data.query) {
        const pattern = `%${query.data.query.replace(/[%_]/g, (m) => `\\${m}`)}%`;
        where = or(ilike(projects.name, pattern), ilike(projects.slug, pattern), ilike(users.email, pattern));
      }

      const [totalRow] = await db.select({ count: sql<number>`count(*)::int` })
        .from(projects)
        .leftJoin(users, eq(users.id, projects.ownerId))
        .where(where);

      const rows = await db.select({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        createdAt: projects.createdAt,
        ownerId: projects.ownerId,
        ownerEmail: users.email,
        ownerName: users.displayName,
      })
        .from(projects)
        .leftJoin(users, eq(users.id, projects.ownerId))
        .where(where)
        .orderBy(desc(projects.createdAt))
        .limit(limit)
        .offset(offset);

      const memberCounts = new Map<string, number>();
      const ids = rows.map((row) => row.id);
      if (ids.length > 0) {
        const counts = await db.select({
          projectId: projectMembers.projectId,
          count: sql<number>`count(*)::int`,
        })
          .from(projectMembers)
          .where(inArray(projectMembers.projectId, ids))
          .groupBy(projectMembers.projectId);
        for (const row of counts) memberCounts.set(row.projectId, row.count);
      }

      return res.json({
        projects: rows.map((row) => ({ ...row, memberCount: memberCounts.get(row.id) ?? 0 })),
        total: totalRow?.count ?? 0,
        page,
        limit,
      });
    } catch (err) {
      console.error("[internal/projects]", err);
      return res.status(500).json({ message: "Failed to load projects" });
    }
  });

  // ── Audit log ─────────────────────────────────────────────────────────────
  app.get("/api/internal/audit", internalRateLimiter, requireStaff, async (req, res) => {
    try {
      const query = z.object({
        page: z.coerce.number().int().min(1).max(10_000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }).safeParse(req.query);
      if (!query.success) return res.status(400).json({ message: "Invalid query" });

      const page = query.data.page ?? 1;
      const limit = query.data.limit ?? 25;
      const offset = (page - 1) * limit;

      const [totalRow] = await db.select({ count: sql<number>`count(*)::int` }).from(auditLogs);

      const rows = await db.select({
        id: auditLogs.id,
        userId: auditLogs.userId,
        action: auditLogs.action,
        details: auditLogs.details,
        ipAddress: auditLogs.ipAddress,
        createdAt: auditLogs.createdAt,
        email: users.email,
      })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.userId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit)
        .offset(offset);

      return res.json({ events: rows, total: totalRow?.count ?? 0, page, limit });
    } catch (err) {
      console.error("[internal/audit]", err);
      return res.status(500).json({ message: "Failed to load the audit log" });
    }
  });

  // ── Sign-in history ───────────────────────────────────────────────────────
  app.get("/api/internal/signins", internalRateLimiter, requireStaff, async (req, res) => {
    try {
      const limit = z.coerce.number().int().min(1).max(200).optional().catch(50).parse(req.query.limit);
      const events = await listAdminSignIns(limit ?? 50);
      return res.json({
        events: events.map((event) => ({
          id: event.id,
          success: event.success,
          failureReason: event.failureReason,
          browser: event.browser,
          os: event.os,
          device: event.device,
          ipAddress: event.ipAddress,
          location: event.location,
          createdAt: event.createdAt,
        })),
      });
    } catch (err) {
      console.error("[internal/signins]", err);
      return res.status(500).json({ message: "Failed to load sign-in history" });
    }
  });

  // ── Admin session control (enforces the single-session rule on demand) ───
  app.post("/api/internal/sessions/revoke-others", internalRateLimiter, requireStaff, async (req, res) => {
    try {
      const user = req.user as User;
      await revokeOtherAdminSessions(user.id, req.sessionID);
      audit(req, "internal.sessions.revoke_others", "Revoked other admin sessions");
      return res.json({ success: true });
    } catch (err) {
      console.error("[internal/sessions/revoke-others]", err);
      return res.status(500).json({ message: "Failed to revoke sessions" });
    }
  });

  // ── Access codes (invitation front door) ─────────────────────────────────
  app.get("/api/internal/access-codes", internalRateLimiter, requireStaff, async (_req, res) => {
    try {
      await ensureAccessCodeSchema();
      const rows = await db
        .select()
        .from(accessCodes)
        .orderBy(desc(accessCodes.createdAt))
        .limit(100);
      return res.json({
        codes: rows.map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          email: row.email,
          note: row.note,
          userId: row.userId,
          redeemedAt: row.redeemedAt,
          createdAt: row.createdAt,
        })),
      });
    } catch (err) {
      console.error("[internal/access-codes]", err);
      return res.status(500).json({ message: "Failed to load access codes" });
    }
  });

  app.post("/api/internal/access-codes", internalRateLimiter, requireStaff, async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(1, "Give the code a name").max(100),
      email: z.string().trim().email("Invalid email address").optional().or(z.literal("")),
      note: z.string().trim().max(280).optional(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0].message });

    try {
      await ensureAccessCodeSchema();
      const code = normalizeAccessCode(generateAccessCode());
      const [row] = await db
        .insert(accessCodes)
        .values({
          code,
          name: parsed.data.name,
          email: parsed.data.email?.trim().toLowerCase() || null,
          note: parsed.data.note?.trim() || null,
        })
        .returning();
      audit(req, "internal.access_code.create", `Created access code for ${parsed.data.name}`);
      return res.status(201).json({
        code: {
          id: row.id,
          code: row.code,
          name: row.name,
          email: row.email,
          note: row.note,
          userId: row.userId,
          redeemedAt: row.redeemedAt,
          createdAt: row.createdAt,
        },
      });
    } catch (err) {
      console.error("[internal/access-codes/create]", err);
      return res.status(500).json({ message: "Failed to create the access code" });
    }
  });
}
