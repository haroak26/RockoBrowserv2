import type { Express, Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { projects, waitlistSubscribers, waitlists, type User } from "@shared/schema";
import {
  isRewardsLive,
  normalizeProjectRewards,
  projectRewardsSchema,
  rewardUnlocked,
  type ProjectRewards,
} from "@shared/rewards";
import { apiRateLimiter, requireAuth } from "./helpers";
import { ensureProjectRewardsSchema } from "../lib/project/schema";
import { recalculateProjectWaitlistPositions } from "../lib/waitlist-queue";
import { invalidatePublicWaitlistsForProject } from "./waitlists";

function currentUser(req: Request): User {
  return req.user as User;
}

async function resolveProject(
  req: Request,
  res: Response,
  projectId?: string | null,
): Promise<string | null> {
  const user = currentUser(req);
  const resolved = projectId || user.lastProjectId || "";
  if (!resolved) {
    res.status(400).json({ message: "No workspace selected" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, resolved);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  return resolved;
}

async function canManageProject(req: Request, projectId: string): Promise<boolean> {
  const access = await storage.canAccessProject(currentUser(req).id, projectId);
  return access.allowed && ["owner", "admin", "editor"].includes(access.role ?? "");
}

type RewardStats = {
  confirmedSubscribers: number;
  referrals: number;
  rewards: { id: string; referrals: number; unlocked: number }[];
};

/**
 * Live progress for a workspace's reward automations: how many confirmed
 * subscribers have reached each reward's referral target.
 */
async function rewardStats(projectId: string, projectRewards: ProjectRewards): Promise<RewardStats> {
  const rows = await db
    .select({
      referralCode: waitlistSubscribers.referralCode,
      referredBy: waitlistSubscribers.referredBy,
    })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(and(eq(waitlists.projectId, projectId), eq(waitlistSubscribers.status, "confirmed")));

  const counts = new Map<string, number>();
  let referrals = 0;
  for (const row of rows) {
    if (!row.referredBy) continue;
    referrals += 1;
    counts.set(row.referredBy, (counts.get(row.referredBy) ?? 0) + 1);
  }

  const owned = rows.map((row) => counts.get(row.referralCode) ?? 0);

  const rewards = projectRewards.rewards.map((reward) => ({
    id: reward.id,
    referrals: reward.referrals,
    unlocked: owned.filter((count) => rewardUnlocked(reward, count)).length,
  }));

  return {
    confirmedSubscribers: rows.length,
    referrals,
    rewards,
  };
}

export function registerRewardRoutes(app: Express): void {
  app.get("/api/projects/:projectId/rewards", requireAuth, async (req, res) => {
    try {
      const projectId = await resolveProject(req, res, String(req.params.projectId));
      if (!projectId) return;
      await ensureProjectRewardsSchema();
      const [project] = await db
        .select({ rewards: projects.rewards })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      const rewards = normalizeProjectRewards(project?.rewards);
      const stats = await rewardStats(projectId, rewards);
      return res.json({ rewards, live: isRewardsLive(rewards), stats });
    } catch (err) {
      console.error("[rewards] load failed:", err);
      return res.status(500).json({ message: "Failed to load rewards" });
    }
  });

  app.put("/api/projects/:projectId/rewards", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const projectId = await resolveProject(req, res, String(req.params.projectId));
      if (!projectId) return;
      if (!(await canManageProject(req, projectId))) {
        return res.status(403).json({ message: "Not authorized" });
      }
      await ensureProjectRewardsSchema();
      const parsed = projectRewardsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid rewards" });
      }
      const rewards: ProjectRewards = {
        status: parsed.data.status,
        rewards: parsed.data.rewards,
      };
      await db.update(projects).set({ rewards }).where(eq(projects.id, projectId));
      // Publishing, pausing or editing a reward changes how far members move,
      // so every queue in the workspace is re-ranked immediately.
      await recalculateProjectWaitlistPositions(projectId);
      await invalidatePublicWaitlistsForProject(projectId);
      const stats = await rewardStats(projectId, rewards);
      return res.json({ rewards, live: isRewardsLive(rewards), stats });
    } catch (err) {
      console.error("[rewards] save failed:", err);
      return res.status(500).json({ message: "Failed to save rewards" });
    }
  });
}
