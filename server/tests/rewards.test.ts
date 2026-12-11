import test from "node:test";
import assert from "node:assert/strict";
import {
  isRewardsLive,
  normalizeProjectRewards,
  projectRewardsSchema,
  rewardProgress,
  rewardProgressLabel,
  rewardUnlockLabel,
  rewardUnlocked,
  unlockedBoostPlaces,
  type Reward,
} from "@shared/rewards";

function reward(overrides: Partial<Reward> = {}): Reward {
  return {
    id: "r1",
    referrals: 3,
    title: "Early access",
    description: "",
    type: "coupon",
    code: "",
    url: "",
    boost: 0,
    ...overrides,
  };
}

test("legacy reward tiers normalize into referral-only rewards", () => {
  const normalized = normalizeProjectRewards({
    status: "published",
    tiers: [
      { id: "t1", threshold: 4, title: "Lifetime free", type: "pricing-discount", code: "EARLY" },
    ],
  });
  assert.equal(normalized.status, "published");
  assert.equal(normalized.rewards.length, 1);
  assert.equal(normalized.rewards[0].type, "coupon", "legacy discount type upgrades to coupon");
  assert.equal(normalized.rewards[0].referrals, 4, "legacy threshold becomes the referral target");
  assert.equal(normalized.rewards[0].code, "EARLY");
  assert.equal(isRewardsLive(normalized), true);
});

test("normalization keeps authored order and upgrades legacy types and gates", () => {
  const normalized = normalizeProjectRewards({
    status: "draft",
    pointsPerReferral: 250,
    rewards: [
      { id: "b", threshold: 10, title: "B", type: "free-month" },
      { id: "a", threshold: 2, title: "A", type: "not-a-type" },
      {
        id: "c",
        title: "C",
        type: "points",
        gate: { type: "points", points: 800, referrals: 1 },
      },
      {
        id: "d",
        title: "D",
        type: "leaderboard-boost",
        boost: 25,
        gate: { type: "referrals_points", referrals: 6, points: 1000 },
      },
    ],
  });
  assert.deepEqual(
    normalized.rewards.map((entry) => entry.id),
    ["b", "a", "c", "d"],
    "the owner's order is preserved",
  );
  assert.equal(normalized.rewards[0].type, "coupon");
  assert.equal(normalized.rewards[1].type, "coupon");
  assert.equal(normalized.rewards[2].type, "coupon");
  assert.equal(normalized.rewards[2].referrals, 4, "800 points converts at the old 250 rate");
  assert.equal(normalized.rewards[3].type, "position-boost");
  assert.equal(normalized.rewards[3].boost, 25);
  assert.equal(
    normalized.rewards[3].referrals,
    6,
    "combined gates keep the larger referral target",
  );
});

test("invalid payloads fall back to an empty draft", () => {
  assert.deepEqual(normalizeProjectRewards("nonsense"), {
    status: "draft",
    rewards: [],
  });
  assert.deepEqual(normalizeProjectRewards({ status: "published" }), {
    status: "draft",
    rewards: [],
  });
});

test("published rewards need at least one reward to go live", () => {
  assert.equal(isRewardsLive({ status: "published", rewards: [] }), false);
  assert.equal(isRewardsLive({ status: "published", rewards: [reward()] }), true);
  assert.equal(isRewardsLive({ status: "draft", rewards: [reward()] }), false);
});

test("reward schema requires a title, a known type and a valid referral target", () => {
  const base = { status: "draft" as const };
  assert.equal(
    projectRewardsSchema.safeParse({
      ...base,
      rewards: [{ id: "a", title: "  ", type: "coupon", referrals: 1 }],
    }).success,
    false,
  );
  assert.equal(
    projectRewardsSchema.safeParse({
      ...base,
      rewards: [{ id: "a", title: "Hi", type: "nope", referrals: 1 }],
    }).success,
    false,
  );
  assert.equal(
    projectRewardsSchema.safeParse({
      ...base,
      rewards: [{ id: "a", title: "Hi", type: "coupon", referrals: 0 }],
    }).success,
    false,
  );
  const parsed = projectRewardsSchema.safeParse({
    ...base,
    rewards: [
      { id: "a", title: "Hi", type: "position-boost", referrals: 5, boost: 25 },
    ],
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.rewards[0].boost, 25);
  }
});

test("rewards unlock at the referral target", () => {
  assert.equal(rewardUnlocked(reward({ referrals: 3 }), 2), false);
  assert.equal(rewardUnlocked(reward({ referrals: 3 }), 3), true);
  assert.equal(rewardUnlocked(reward({ referrals: 3 }), 9), true);
});

test("labels spell out the referral target and progress", () => {
  assert.equal(rewardUnlockLabel(3), "3 referrals");
  assert.equal(rewardUnlockLabel(1), "1 referral");
  assert.equal(rewardProgressLabel(2, 3), "2 / 3 referrals");
  assert.equal(rewardProgressLabel(9, 3), "3 / 3 referrals");
});

test("rewardProgress reports unlocked and next rewards", () => {
  const rewards = [
    reward({ id: "a", referrals: 1 }),
    reward({ id: "b", referrals: 5 }),
    reward({ id: "c", referrals: 10 }),
  ];
  const progress = rewardProgress(3, rewards);
  assert.deepEqual(
    progress.unlocked.map((entry) => entry.id),
    ["a"],
  );
  assert.equal(progress.next?.id, "b");
  assert.equal(progress.unlockedCount, 1);

  const advanced = rewardProgress(5, rewards);
  assert.deepEqual(
    advanced.unlocked.map((entry) => entry.id),
    ["a", "b"],
  );
  assert.equal(advanced.next?.id, "c");
});

test("unlocked position boosts add up on top of referral boosts", () => {
  const rewards = [
    reward({ id: "boost-1", type: "position-boost", boost: 5, referrals: 2 }),
    reward({ id: "boost-2", type: "position-boost", boost: 20, referrals: 5 }),
    reward({ id: "coupon", type: "coupon", boost: 0, referrals: 3 }),
  ];
  assert.equal(unlockedBoostPlaces(1, rewards), 0);
  assert.equal(unlockedBoostPlaces(2, rewards), 5);
  assert.equal(unlockedBoostPlaces(5, rewards), 25);
});
