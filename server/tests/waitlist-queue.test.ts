import test from "node:test";
import assert from "node:assert/strict";
import { rankWaitlistQueue } from "@shared/waitlist-queue";

function member(id: string, joinOrder: number, moveUp = 0) {
  return { id, joinOrder, moveUp };
}

test("a waitlist without boosts keeps join order", () => {
  const ranked = rankWaitlistQueue([
    member("c", 3),
    member("a", 1),
    member("b", 2),
  ]);
  assert.deepEqual([...ranked], [
    ["a", 1],
    ["b", 2],
    ["c", 3],
  ]);
});

test("moving up five places from sixth lands first and shifts everyone down", () => {
  const ranked = rankWaitlistQueue([
    member("filler-1", 1),
    member("filler-2", 2),
    member("filler-3", 3),
    member("filler-4", 4),
    member("filler-5", 5),
    member("alice", 6, 5),
    member("bob", 7),
  ]);
  assert.equal(ranked.get("alice"), 1);
  assert.equal(ranked.get("filler-1"), 2);
  assert.equal(ranked.get("filler-5"), 6);
  assert.equal(ranked.get("bob"), 7);
});

test("reward position boosts stack on top of referral boosts", () => {
  const ranked = rankWaitlistQueue([
    member("a", 1),
    member("b", 2),
    member("c", 3),
    member("d", 4),
    member("e", 5),
    member("boosted", 6, 5 + 4),
  ]);
  assert.equal(ranked.get("boosted"), 1, "nine places up from sixth clamps to first");
  assert.equal(ranked.get("a"), 2);
});

test("a late joiner with enough referrals can pass earlier members", () => {
  const ranked = rankWaitlistQueue([
    member("early", 1),
    member("middle", 2),
    member("late", 3, 5),
  ]);
  assert.equal(ranked.get("late"), 1);
  assert.equal(ranked.get("early"), 2);
  assert.equal(ranked.get("middle"), 3);
});

test("equal targets resolve to the member moving further up", () => {
  const ranked = rankWaitlistQueue([
    member("a", 1),
    member("b", 2),
    member("c", 3),
    member("steady", 4),
    member("e", 5),
    member("mover", 6, 2),
  ]);
  assert.equal(ranked.get("mover"), 4);
  assert.equal(ranked.get("steady"), 5);
});
