import test from "node:test";
import assert from "node:assert/strict";
import {
  communityAllowsDirectSignup,
  communityBoardAudience,
  normalizeCommunityConfig,
} from "@shared/community";

test("a public board is scoped to waitlist subscribers in Collect and everyone in Live", () => {
  const config = normalizeCommunityConfig({ visibility: "public" }, "Acme");
  const launchedAt = new Date();

  assert.equal(communityBoardAudience(config, null, "collect"), "closed");
  assert.equal(communityBoardAudience(config, null, "live"), "closed");
  assert.equal(communityBoardAudience(config, launchedAt, "collect"), "waitlist");
  assert.equal(communityBoardAudience(config, launchedAt, "live"), "public");
  assert.equal(
    communityBoardAudience({ visibility: "private" }, launchedAt, "collect"),
    "private",
  );
  assert.equal(
    communityBoardAudience({ visibility: "private" }, launchedAt, "live"),
    "private",
  );
});

test("direct signups only open when the board is public to everyone", () => {
  const config = normalizeCommunityConfig({ visibility: "public" }, "Acme");
  const launchedAt = new Date();

  assert.equal(
    communityAllowsDirectSignup(config, { launchedAt, stage: "live" }),
    true,
  );
  assert.equal(
    communityAllowsDirectSignup(config, { launchedAt, stage: "collect" }),
    false,
  );
  assert.equal(communityAllowsDirectSignup(config, { launchedAt: null, stage: "live" }), false);
  assert.equal(
    communityAllowsDirectSignup(
      { visibility: "private" },
      { launchedAt, stage: "live" },
    ),
    false,
  );
});
