import test from "node:test";
import assert from "node:assert/strict";
import { WAITLIST_STATUSES } from "@shared/schema";
import { waitlistSignupState } from "@shared/waitlist";

test("waitlists can be live, paused or permanently closed", () => {
  assert.deepEqual([...WAITLIST_STATUSES], ["draft", "published", "paused", "closed"]);
});

test("closed always wins over the plan cap", () => {
  assert.equal(waitlistSignupState("draft", 0, 50), "draft");
  assert.equal(waitlistSignupState("paused", 0, 50), "paused");
  assert.equal(waitlistSignupState("closed", 0, 50), "closed");
  assert.equal(waitlistSignupState("closed", 0, null), "closed");
  assert.equal(waitlistSignupState("published", 49, 50), "open");
  assert.equal(waitlistSignupState("published", 50, 50), "full");
});
