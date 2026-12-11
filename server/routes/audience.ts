import type { Express, Request, Response } from "express";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  DEFAULT_AUDIENCE_SETTINGS,
  EMAIL_HEALTH_STATUSES,
  audienceSettingsPatchSchema,
  normalizeAudienceSettings,
} from "@shared/audience";
import { projects, waitlists, waitlistSubscribers, type User } from "@shared/schema";
import { db } from "../db";
import { storage } from "../storage";
import { apiRateLimiter, requireAuth } from "./helpers";
import { analyzeProjectAudience } from "../lib/audience/email-intelligence";
import { ensureAudienceSchema } from "../lib/audience/schema";

const audienceQuerySchema = z.object({
  projectId: z.string().optional(),
  health: z.enum(["all", ...EMAIL_HEALTH_STATUSES]).optional().default("all"),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

async function resolveAudienceProject(
  req: Request,
  res: Response,
  write = false,
): Promise<{ projectId: string; role: string } | null> {
  const user = req.user as User;
  const requested =
    (typeof req.query.projectId === "string" ? req.query.projectId : undefined) ??
    (typeof req.body?.projectId === "string" ? req.body.projectId : undefined) ??
    user.lastProjectId ??
    "";
  if (!requested) {
    res.status(400).json({ message: "No workspace selected" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, requested);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (write && !["owner", "admin", "editor"].includes(access.role ?? "")) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return { projectId: requested, role: access.role ?? "viewer" };
}

function countFilter(status: string) {
  return sql<number>`count(*) filter (where ${waitlistSubscribers.emailHealth} = ${status})::int`;
}

export function registerAudienceRoutes(app: Express): void {
  app.get("/api/audience", apiRateLimiter, requireAuth, async (req, res) => {
    await ensureAudienceSchema();
    const access = await resolveAudienceProject(req, res);
    if (!access) return;

    const parsed = audienceQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: "Invalid query" });
    const { health, q, page, limit } = parsed.data;

    const [project] = await db
      .select({ audienceSettings: projects.audienceSettings })
      .from(projects)
      .where(eq(projects.id, access.projectId))
      .limit(1);
    if (!project) return res.status(404).json({ message: "Workspace not found" });

    const where = and(
      eq(waitlists.projectId, access.projectId),
      health === "all" ? undefined : eq(waitlistSubscribers.emailHealth, health),
      q
        ? or(
            ilike(waitlistSubscribers.email, `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`),
            ilike(waitlistSubscribers.name, `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`),
          )
        : undefined,
    );

    const [counts] = await db
      .select({
        all: sql<number>`count(*)::int`,
        deliverable: countFilter("deliverable"),
        risky: countFilter("risky"),
        disposable: countFilter("disposable"),
        undeliverable: countFilter("undeliverable"),
        unknown: countFilter("unknown"),
      })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(eq(waitlists.projectId, access.projectId));

    const [filtered] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(where);

    const rows = await db
      .select({
        id: waitlistSubscribers.id,
        email: waitlistSubscribers.email,
        name: waitlistSubscribers.name,
        status: waitlistSubscribers.status,
        communityStatus: waitlistSubscribers.communityStatus,
        health: waitlistSubscribers.emailHealth,
        healthReason: waitlistSubscribers.emailHealthReason,
        healthScore: waitlistSubscribers.emailHealthScore,
        healthCheckedAt: waitlistSubscribers.emailHealthCheckedAt,
        enrichment: waitlistSubscribers.emailEnrichment,
        enrichedAt: waitlistSubscribers.emailEnrichedAt,
        createdAt: waitlistSubscribers.createdAt,
      })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(where)
      .orderBy(desc(waitlistSubscribers.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);

    return res.json({
      settings: normalizeAudienceSettings(
        project.audienceSettings ?? DEFAULT_AUDIENCE_SETTINGS,
      ),
      rows,
      total: filtered?.total ?? 0,
      counts: {
        all: counts?.all ?? 0,
        deliverable: counts?.deliverable ?? 0,
        risky: counts?.risky ?? 0,
        disposable: counts?.disposable ?? 0,
        undeliverable: counts?.undeliverable ?? 0,
        unknown: counts?.unknown ?? 0,
      },
      page,
      limit,
      hasMore: (page - 1) * limit + rows.length < (filtered?.total ?? 0),
    });
  });

  app.patch("/api/audience/settings", apiRateLimiter, requireAuth, async (req, res) => {
    await ensureAudienceSchema();
    const access = await resolveAudienceProject(req, res, true);
    if (!access) return;

    const parsed = audienceSettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid settings" });

    const [project] = await db
      .select({ audienceSettings: projects.audienceSettings })
      .from(projects)
      .where(eq(projects.id, access.projectId))
      .limit(1);
    if (!project) return res.status(404).json({ message: "Workspace not found" });

    const settings = normalizeAudienceSettings({
      ...normalizeAudienceSettings(project.audienceSettings ?? DEFAULT_AUDIENCE_SETTINGS),
      ...parsed.data,
    });

    await db
      .update(projects)
      .set({ audienceSettings: settings })
      .where(eq(projects.id, access.projectId));

    return res.json({ settings });
  });

  app.post("/api/audience/recheck", apiRateLimiter, requireAuth, async (req, res) => {
    await ensureAudienceSchema();
    const access = await resolveAudienceProject(req, res, true);
    if (!access) return;

    setImmediate(() => {
      void analyzeProjectAudience(access.projectId).catch((error) =>
        console.error("[audience] recheck failed:", error),
      );
    });

    return res.status(202).json({ queued: true });
  });
}
