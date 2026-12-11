import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db";
import {
  projects,
  waitlistSubscribers,
  waitlists,
} from "@shared/schema";
import type { FirstMemberCelebration } from "@shared/milestones";

export type FirstMemberMilestone = {
  projectId: string;
  projectName: string;
  projectSlug: string;
  ownerId: string;
};

/**
 * Atomically claims the one-time first-member slot for a workspace. The
 * conditional update means two confirmations racing at the same moment can
 * never both send the milestone email.
 */
export async function claimFirstMemberMilestone(
  projectId: string,
): Promise<FirstMemberMilestone | null> {
  const [row] = await db
    .update(projects)
    .set({ firstMemberAt: new Date() })
    .where(and(eq(projects.id, projectId), isNull(projects.firstMemberAt)))
    .returning({
      projectId: projects.id,
      projectName: projects.name,
      projectSlug: projects.slug,
      ownerId: projects.ownerId,
    });
  return row ?? null;
}

/**
 * The next uncelebrated workspace milestone for a user. Only the workspace
 * owner receives the first-member email, so only the owner sees the popup.
 */
export async function getPendingFirstMemberCelebration(
  userId: string,
): Promise<FirstMemberCelebration | null> {
  const [row] = await db
    .select({
      projectId: projects.id,
      projectName: projects.name,
      projectSlug: projects.slug,
      firstMemberAt: projects.firstMemberAt,
    })
    .from(projects)
    .where(
      and(
        eq(projects.ownerId, userId),
        isNotNull(projects.firstMemberAt),
        isNull(projects.firstMemberCelebratedAt),
      ),
    )
    .orderBy(asc(projects.firstMemberAt))
    .limit(1);

  if (!row?.firstMemberAt) return null;

  const [total] = await db
    .select({ value: count() })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.projectId, row.projectId),
        eq(waitlistSubscribers.status, "confirmed"),
      ),
    );

  return {
    projectId: row.projectId,
    projectName: row.projectName,
    projectSlug: row.projectSlug,
    memberCount: total?.value ?? 1,
    firstMemberAt: row.firstMemberAt.toISOString(),
  };
}

/** Marks the milestone seen for this owner so the popup never repeats. */
export async function markFirstMemberCelebrationSeen(
  userId: string,
  projectId: string,
): Promise<boolean> {
  const [row] = await db
    .update(projects)
    .set({ firstMemberCelebratedAt: new Date() })
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.ownerId, userId),
        isNull(projects.firstMemberCelebratedAt),
      ),
    )
    .returning({ id: projects.id });
  return Boolean(row);
}
