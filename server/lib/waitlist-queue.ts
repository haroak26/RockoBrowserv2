import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { projects, waitlistSubscribers, waitlists } from "@shared/schema";
import { isRewardsLive, normalizeProjectRewards, unlockedBoostPlaces } from "@shared/rewards";
import { WAITLIST_REFERRAL_BOOST } from "@shared/waitlist";
import { rankWaitlistQueue } from "@shared/waitlist-queue";

/**
 * Recompute the live queue positions for one waitlist.
 *
 * Join order is immutable; confirmed referrals and unlocked position rewards
 * move a member up, and everyone they pass moves down. Positions are persisted
 * so every list (dashboard, CSV, confirmation page, emails) reads the same
 * enforced order instead of applying a display-only offset.
 */
export async function recalculateWaitlistPositions(
  waitlistId: string,
): Promise<Map<string, number>> {
  return db.transaction(async (tx) => {
    // Same lock key as signup/import position assignment, so a new member can
    // never land between a ranking pass and the position write.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${waitlistId}))`);

    const [waitlist] = await tx
      .select({ projectId: waitlists.projectId })
      .from(waitlists)
      .where(eq(waitlists.id, waitlistId))
      .limit(1);
    if (!waitlist) return new Map<string, number>();

    const [project] = await tx
      .select({ rewards: projects.rewards })
      .from(projects)
      .where(eq(projects.id, waitlist.projectId))
      .limit(1);
    const rewards = normalizeProjectRewards(project?.rewards);
    const rewardsLive = isRewardsLive(rewards);

    const members = await tx
      .select({
        id: waitlistSubscribers.id,
        joinOrder: waitlistSubscribers.joinOrder,
        position: waitlistSubscribers.position,
        referralCode: waitlistSubscribers.referralCode,
        referredBy: waitlistSubscribers.referredBy,
        status: waitlistSubscribers.status,
      })
      .from(waitlistSubscribers)
      .where(
        and(
          eq(waitlistSubscribers.waitlistId, waitlistId),
          ne(waitlistSubscribers.status, "unsubscribed"),
        ),
      );

    const referralCounts = new Map<string, number>();
    for (const member of members) {
      if (member.status !== "confirmed" || !member.referredBy) continue;
      referralCounts.set(member.referredBy, (referralCounts.get(member.referredBy) ?? 0) + 1);
    }

    const resolved = members.map((member) => {
      const referrals = referralCounts.get(member.referralCode) ?? 0;
      const rewardBoost = rewardsLive
        ? unlockedBoostPlaces(referrals, rewards.rewards)
        : 0;
      return {
        id: member.id,
        // Older rows created before `join_order` existed still carry their
        // original join order in `position`; persist that copy on this pass.
        joinOrder: member.joinOrder > 0 ? member.joinOrder : member.position,
        moveUp: WAITLIST_REFERRAL_BOOST * referrals + rewardBoost,
      };
    });

    const ranked = rankWaitlistQueue(resolved);

    if (ranked.size > 0) {
      const values = sql.join(
        resolved.map((member) => {
          const position = ranked.get(member.id) ?? 0;
          return sql`(${member.id}::uuid, ${member.joinOrder}::int, ${position}::int)`;
        }),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE ${waitlistSubscribers} AS m
        SET "position" = v."position", "join_order" = v."join_order"
        FROM (VALUES ${values}) AS v("id", "join_order", "position")
        WHERE m."id" = v."id"
      `);
    }

    return ranked;
  });
}

/** Recompute every waitlist in a workspace, e.g. after reward rules change. */
export async function recalculateProjectWaitlistPositions(projectId: string): Promise<void> {
  const rows = await db
    .select({ id: waitlists.id })
    .from(waitlists)
    .where(eq(waitlists.projectId, projectId));
  for (const row of rows) {
    await recalculateWaitlistPositions(row.id);
  }
}

/**
 * Startup repair for workspaces whose rewards are already live. Only their
 * waitlists are touched, so an instance with no rewarded queues pays one query.
 */
export async function recalculateRewardedWaitlistPositions(): Promise<void> {
  const rows = await db
    .select({ id: waitlists.id })
    .from(waitlists)
    .innerJoin(projects, eq(projects.id, waitlists.projectId))
    .where(sql`${projects.rewards} ->> 'status' = 'published'`);
  for (const row of rows) {
    await recalculateWaitlistPositions(row.id);
  }
}
