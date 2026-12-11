/**
 * Waitlist queue ranking.
 *
 * A waitlist is an ordered list: without boosts its order is join order. Every
 * confirmed referral and every unlocked position reward moves a member up by a
 * number of places, which pushes the members they pass down one place each.
 */

export type WaitlistQueueMember = {
  id: string;
  /** Immutable join order assigned when the member first signed up. */
  joinOrder: number;
  /** Places the member moves up from referrals and unlocked rewards. */
  moveUp: number;
};

function safeInt(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : 0;
}

/**
 * Final queue positions, keyed by member id. Positions are 1-based and unique.
 *
 * A member's score is their join rank minus the places they move up. Ties go to
 * the member moving further, so "move up 5 places" from #6 lands at #1 and the
 * previous #1 moves down to #2, exactly like removing a card from a list and
 * reinserting it higher.
 */
export function rankWaitlistQueue<T extends WaitlistQueueMember>(members: T[]): Map<string, number> {
  const ordered = members
    .map((member) => ({
      member,
      joinOrder: safeInt(member.joinOrder),
      moveUp: Math.max(0, safeInt(member.moveUp)),
    }))
    .sort(
      (a, b) =>
        a.joinOrder - b.joinOrder ||
        a.member.id.localeCompare(b.member.id),
    );

  const scored = ordered.map((entry, index) => ({
    ...entry,
    joinRank: index + 1,
    score: index + 1 - entry.moveUp,
  }));

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      b.moveUp - a.moveUp ||
      a.joinRank - b.joinRank ||
      a.member.id.localeCompare(b.member.id),
  );

  return new Map(scored.map((entry, index) => [entry.member.id, index + 1]));
}
