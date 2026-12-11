import { z } from "zod";

/**
 * Referral rewards.
 *
 * A project owner defines one simple rule per reward: when a member reaches X
 * confirmed referrals, give the reward. Rewards are either extra places up the
 * waitlist or a coupon code. They stay a private draft until the owner launches
 * them, after which subscribers see them on the confirmation page, in the
 * portal and in the "You're on the list" email.
 */

export const REWARD_STATUSES = ["draft", "published"] as const;
export type RewardStatus = (typeof REWARD_STATUSES)[number];

/* ── Presets: what the member receives ──────────────────────────────────── */

/** The two reward kinds offered in the reward editor. */
export const REWARD_TYPES = ["position-boost", "coupon"] as const;
export type RewardType = (typeof REWARD_TYPES)[number];

export type RewardTypeMeta = {
  label: string;
  /** Short line shown under the preset picker. */
  hint: string;
  /** Optional delivery fields for this kind of reward. */
  codeLabel?: string;
  codePlaceholder?: string;
  urlLabel?: string;
  urlPlaceholder?: string;
  /** Position boost field. */
  boostLabel?: string;
  boostPlaceholder?: string;
};

export const REWARD_TYPE_META: Record<RewardType, RewardTypeMeta> = {
  "position-boost": {
    label: "Move up the list",
    hint: "Give the member extra places up the waitlist the moment it unlocks.",
    boostLabel: "Places moved up",
    boostPlaceholder: "e.g. 25",
  },
  coupon: {
    label: "Coupon code",
    hint: "A code members paste at checkout, with an optional redeem link.",
    codeLabel: "Coupon code",
    codePlaceholder: "e.g. EARLY20",
    urlLabel: "Redeem link",
    urlPlaceholder: "https://…",
  },
};

/** Legacy preset ids kept so stored rewards upgrade without losing data. */
const LEGACY_TYPE_MAP: Record<string, RewardType> = {
  "leaderboard-boost": "position-boost",
  "pricing-discount": "coupon",
  "free-month": "coupon",
  points: "coupon",
  "early-access": "coupon",
  custom: "coupon",
};

export const MAX_REWARDS = 12;
export const MAX_REWARD_TITLE = 80;
export const MAX_REWARD_DESCRIPTION = 200;
export const MAX_REWARD_CODE = 64;
export const MAX_REWARD_URL = 400;
/** Confirmed referrals required for the top reward, used to cap thresholds. */
export const MAX_REWARD_THRESHOLD = 10_000;
/** Places a position boost can move a member up. */
export const MAX_REWARD_BOOST = 1_000;
/** Fallback rate used when upgrading legacy points-based rewards. */
const LEGACY_POINTS_PER_REFERRAL = 100;

export type Reward = {
  id: string;
  /** Confirmed referrals the member must bring before this unlocks. */
  referrals: number;
  title: string;
  description: string;
  /** What kind of reward this is, picked from the preset picker. */
  type: RewardType;
  /** Optional coupon code the subscriber receives when this unlocks. */
  code: string;
  /** Optional redemption link shown next to the code. */
  url: string;
  /** Places the member moves up when a position boost unlocks. */
  boost: number;
};

export type ProjectRewards = {
  status: RewardStatus;
  rewards: Reward[];
};

export const EMPTY_REWARDS: ProjectRewards = {
  status: "draft",
  rewards: [],
};

export const rewardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  referrals: z.number().int().min(1).max(MAX_REWARD_THRESHOLD),
  title: z.string().trim().min(1, "Add a reward title").max(MAX_REWARD_TITLE),
  description: z.string().trim().max(MAX_REWARD_DESCRIPTION).default(""),
  type: z.enum(REWARD_TYPES),
  code: z.string().trim().max(MAX_REWARD_CODE).default(""),
  url: z.string().trim().max(MAX_REWARD_URL).default(""),
  boost: z.number().int().min(0).max(MAX_REWARD_BOOST).default(0),
});

export const projectRewardsSchema = z.object({
  status: z.enum(REWARD_STATUSES),
  rewards: z.array(rewardSchema).max(MAX_REWARDS),
});

function rewardTypeFor(value: unknown): RewardType {
  if (typeof value === "string" && (REWARD_TYPES as readonly string[]).includes(value)) {
    return value as RewardType;
  }
  if (typeof value === "string" && LEGACY_TYPE_MAP[value]) return LEGACY_TYPE_MAP[value];
  return "coupon";
}

function positiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

/**
 * Confirmed referrals a stored reward needs. Handles the referral gate, the
 * old bare `threshold` field and points-based gates, which convert at the
 * workspace's old points rate so existing milestones keep their distance.
 */
function legacyReferrals(reward: Record<string, unknown>, pointsRate: number): number {
  if (reward.referrals !== undefined) return positiveInt(reward.referrals, 1);
  if (reward.threshold !== undefined) return positiveInt(reward.threshold, 1);
  const gate =
    reward.gate && typeof reward.gate === "object"
      ? (reward.gate as Record<string, unknown>)
      : null;
  if (!gate) return 1;
  const referrals = positiveInt(gate.referrals, 1);
  if (gate.type === "points") {
    return Math.max(1, Math.ceil(positiveInt(gate.points, 1) / pointsRate));
  }
  if (gate.type === "referrals_points") {
    return Math.max(referrals, Math.ceil(positiveInt(gate.points, 1) / pointsRate));
  }
  return referrals;
}

/**
 * Defensive parse of whatever is stored in the jsonb column.
 *
 * Accepts the legacy `{ status, tiers }` shape and legacy reward fields
 * (`threshold`, `gate`, `pricing-discount` / `free-month` / `points` types),
 * upgrading them into the referral-only model so no owner loses their list.
 */
export function normalizeProjectRewards(value: unknown): ProjectRewards {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const list = Array.isArray(source.rewards)
    ? source.rewards
    : Array.isArray(source.tiers)
      ? source.tiers
      : null;
  if (!list) return EMPTY_REWARDS;

  const pointsRate = positiveInt(source.pointsPerReferral, LEGACY_POINTS_PER_REFERRAL);
  const prepared = list.map((entry) => {
    const reward =
      entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const boost = Number(reward.boost);
    return {
      id: typeof reward.id === "string" ? reward.id : "",
      referrals: legacyReferrals(reward, pointsRate),
      title: typeof reward.title === "string" ? reward.title : "",
      description: typeof reward.description === "string" ? reward.description : "",
      type: rewardTypeFor(reward.type),
      code: typeof reward.code === "string" ? reward.code : "",
      url: typeof reward.url === "string" ? reward.url : "",
      boost: Number.isFinite(boost) && boost > 0 ? Math.floor(boost) : 0,
    };
  });

  const parsed = projectRewardsSchema.safeParse({
    status: source.status,
    rewards: prepared,
  });
  if (!parsed.success) return EMPTY_REWARDS;
  return {
    status: parsed.data.status,
    rewards: parsed.data.rewards,
  };
}

/** Rewards are live once the owner has published at least one reward. */
export function isRewardsLive(rewards: ProjectRewards | null | undefined): boolean {
  return rewards?.status === "published" && (rewards.rewards?.length ?? 0) > 0;
}

/* ── Reward math (shared by the app, the portal, emails and stats) ──────── */

/** A safe referral target from a payload that may predate the flat model. */
export function safeRewardReferrals(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

/** Whether the member has reached the reward's referral target. */
export function rewardUnlocked(reward: Reward, referrals: number): boolean {
  return referrals >= safeRewardReferrals(reward.referrals);
}

/** Human label for a target: "3 referrals", "1 referral". */
export function rewardUnlockLabel(referrals: number): string {
  const target = safeRewardReferrals(referrals);
  return `${target} referral${target === 1 ? "" : "s"}`;
}

/** Progress label for a locked reward: "2 / 3 referrals". */
export function rewardProgressLabel(referrals: number, required: number): string {
  const target = safeRewardReferrals(required);
  const current = Math.max(0, Math.floor(Number(referrals) || 0));
  return `${Math.min(current, target)} / ${target} referral${target === 1 ? "" : "s"}`;
}

export type RewardProgress = {
  unlocked: Reward[];
  next: Reward | null;
  unlockedCount: number;
};

/** Which rewards a member has unlocked, and the next one to chase. */
export function rewardProgress(referrals: number, rewards: Reward[]): RewardProgress {
  const unlocked = rewards.filter((reward) => rewardUnlocked(reward, referrals));
  const next = rewards.find((reward) => !rewardUnlocked(reward, referrals)) ?? null;
  return { unlocked, next, unlockedCount: unlocked.length };
}

/** Extra waitlist places the member has earned from unlocked position boosts. */
export function unlockedBoostPlaces(referrals: number, rewards: Reward[]): number {
  return rewards.reduce((total, reward) => {
    if (reward.type !== "position-boost") return total;
    if (!rewardUnlocked(reward, referrals)) return total;
    const boost = Number(reward.boost);
    return total + (Number.isFinite(boost) && boost > 0 ? Math.floor(boost) : 0);
  }, 0);
}
