import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_DELETION_HOLD_DAYS,
  ACCOUNT_DELETION_HOLD_MS,
  BLOCKED_SIGNUP_CODE,
  BLOCKED_SIGNUP_MESSAGE,
  deletionHoldExpiry,
} from "@shared/account-safety";

test("deleted-account email hold lasts 14 days", () => {
  const now = new Date("2026-11-05T12:00:00.000Z");
  assert.equal(ACCOUNT_DELETION_HOLD_DAYS, 14);
  assert.equal(ACCOUNT_DELETION_HOLD_MS, 14 * 24 * 60 * 60 * 1000);
  assert.equal(
    deletionHoldExpiry(now).toISOString(),
    "2026-11-19T12:00:00.000Z",
  );
});

test("blocked signup response is stable and explicit", () => {
  assert.equal(BLOCKED_SIGNUP_CODE, "email-blocked");
  assert.match(BLOCKED_SIGNUP_MESSAGE, /already been used for a Rocko account/i);
  assert.match(BLOCKED_SIGNUP_MESSAGE, /blocked from creating a new account/i);
  assert.match(BLOCKED_SIGNUP_MESSAGE, /generous free tier/i);
});
