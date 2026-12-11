import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_COMMUNITY_WELCOME_BODY,
  COMMUNITY_MAX_WELCOME_BODY,
  communityAllowsDirectSignup,
  communityAllowsWaitlistJoin,
  communityBoardAudience,
  communityRoleCanWrite,
  defaultCommunityConfig,
  effectiveCommunityConfig,
  normalizeCommunityConfig,
} from "@shared/community";
import {
  buildCommunityRejectedEmail,
  buildCommunityWelcomeEmail,
} from "../lib/community/emails";
import { inferFeedbackKinds } from "../lib/community/auto-feedback";

test("community config defaults to an optional welcome email", () => {
  const config = defaultCommunityConfig("Acme Builders");
  assert.equal(config.emails.welcome.enabled, false);
  assert.ok(config.emails.welcome.subject.length > 0);
  assert.ok(config.emails.welcome.body.includes("{{community_name}}"));
});

test("communities start as private, read-only betas with instant member access", () => {
  const config = defaultCommunityConfig("Acme Builders");
  assert.equal(config.visibility, "private");
  assert.equal(config.approval, "on_join");
  assert.equal(config.allowWaitlistJoin, true);
  assert.equal(config.membersCanPost, false);
  assert.equal(normalizeCommunityConfig({}, "Acme").approval, "on_join");
  assert.equal(normalizeCommunityConfig({ approval: "auto" }, "Acme").approval, "on_join");
  assert.equal(normalizeCommunityConfig({ approval: "on_launch" }, "Acme").approval, "on_launch");
});

test("private communities close their doors until the owner opts in", () => {
  const closed = normalizeCommunityConfig({ visibility: "private" }, "Acme");
  assert.equal(communityAllowsWaitlistJoin(closed), false);
  assert.equal(communityAllowsDirectSignup(closed), false);

  const waitlistOpen = normalizeCommunityConfig(
    { visibility: "private", allowWaitlistJoin: true },
    "Acme",
  );
  assert.equal(communityAllowsWaitlistJoin(waitlistOpen), true);
  assert.equal(communityAllowsDirectSignup(waitlistOpen), false);

  const publicBoard = normalizeCommunityConfig({ visibility: "public" }, "Acme");
  assert.equal(communityAllowsDirectSignup(publicBoard), true);
  assert.equal(communityAllowsWaitlistJoin(publicBoard), false);
  assert.equal(
    communityAllowsWaitlistJoin({ ...publicBoard, allowWaitlistJoin: true }),
    true,
  );
});

test("pre-launch config is always private and read-only", () => {
  const config = normalizeCommunityConfig({ visibility: "public", membersCanPost: true }, "Acme");
  const beta = effectiveCommunityConfig(config, null);
  assert.equal(beta.visibility, "private");
  assert.equal(beta.membersCanPost, false);
  assert.deepEqual(effectiveCommunityConfig(config, new Date()), config);
});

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

test("only workspace writers can publish when member posting is off", () => {
  assert.equal(communityRoleCanWrite("owner"), true);
  assert.equal(communityRoleCanWrite("admin"), true);
  assert.equal(communityRoleCanWrite("editor"), true);
  assert.equal(communityRoleCanWrite("viewer"), false);
  assert.equal(communityRoleCanWrite(null), false);
});

test("community welcome email settings survive normalization and clamp", () => {
  const normalized = normalizeCommunityConfig({
    name: "Acme",
    emails: {
      welcome: {
        enabled: true,
        subject: "Welcome to {{community_name}}",
        body: "x".repeat(COMMUNITY_MAX_WELCOME_BODY + 500),
      },
    },
  });
  assert.equal(normalized.emails.welcome.enabled, true);
  assert.equal(normalized.emails.welcome.subject, "Welcome to {{community_name}}");
  assert.equal(normalized.emails.welcome.body.length, COMMUNITY_MAX_WELCOME_BODY);

  const missing = normalizeCommunityConfig({ emails: {} });
  assert.equal(missing.emails.welcome.enabled, false);
  assert.equal(missing.emails.welcome.body, DEFAULT_COMMUNITY_WELCOME_BODY);
});

test("welcome email replaces member tokens and links the community", () => {
  const email = buildCommunityWelcomeEmail({
    brandName: "Acme",
    communityName: "Acme Builders",
    subject: "You're in — {{community_name}}",
    body: "Hi {{name}},\n\nSee you inside.\n\n{{community_url}}",
    communityUrl: "https://app.test/c/acme-builders",
    memberName: "Priya",
    accent: "#f97316",
  });

  assert.equal(email.subject, "You're in — Acme Builders");
  assert.match(email.text, /Hi Priya,/);
  assert.match(email.text, /https:\/\/app\.test\/c\/acme-builders/);
  assert.match(email.html, /Sign in to Acme Builders/);
});

test("welcome email carries the community, sign-in details and referral link", () => {
  const email = buildCommunityWelcomeEmail({
    brandName: "Acme",
    communityName: "Acme Builders",
    communityDescription: "A place for early builders.",
    subject: "Welcome to {{community_name}}",
    body: "Hi {{name}},\n\nYour membership is active.",
    communityUrl: "https://app.test/c/acme-builders",
    memberName: "Priya",
    memberEmail: "priya@example.com",
    signInUrl: "https://app.test/c/acme-builders/auth?next=/c/acme-builders",
    referralUrl: "https://app.test/w/acme?ref=PRIYA",
    actionUrl: "https://app.test/api/communities/acme-builders/member/magic?token=x",
    actionLabel: "Sign in to Acme Builders",
  });

  assert.equal(email.subject, "Welcome to Acme Builders");
  assert.match(email.html, /A place for early builders/);
  assert.match(email.html, /priya@example\.com/);
  assert.match(email.html, /c\/acme-builders\/auth/);
  assert.match(email.html, /ref=PRIYA/);
  assert.match(email.text, /Referral link: https:\/\/app\.test\/w\/acme\?ref=PRIYA/);
});

test("welcome email escapes user copy", () => {
  const email = buildCommunityWelcomeEmail({
    communityName: "Acme",
    subject: "Hi",
    body: "<script>alert('x')</script>",
    communityUrl: "https://app.test/c/acme",
    memberName: null,
    accent: "#f97316",
  });
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /&lt;script&gt;/);
});

test("rejection email includes the owner's reason when provided", () => {
  const withReason = buildCommunityRejectedEmail({
    communityName: "Acme Builders",
    reason: "We're prioritising teams with an active use case.",
    accent: "#f97316",
  });
  assert.match(withReason.text, /Reason: We're prioritising teams/);
  assert.match(withReason.html, /prioritising teams/);

  const withoutReason = buildCommunityRejectedEmail({
    communityName: "Acme Builders",
    reason: "  ",
    accent: "#f97316",
  });
  assert.doesNotMatch(withoutReason.text, /Reason:/);
  assert.match(withoutReason.text, /still on the waitlist/i);
});

test("feedback triage uses the tag and bug/feature language", () => {
  assert.deepEqual(
    inferFeedbackKinds({ tag: "Bug", title: "The export button is missing" }),
    ["bug"],
  );
  assert.deepEqual(
    inferFeedbackKinds({ tag: "Feedback", title: "Authentication with Google is not working" }),
    ["bug"],
  );
  assert.deepEqual(
    inferFeedbackKinds({ tag: "Feedback", title: "Please add dark mode to the embed" }),
    ["feature_request"],
  );
  assert.deepEqual(
    inferFeedbackKinds({ tag: "Feedback", title: "ha" }),
    ["feedback"],
  );
  assert.deepEqual(
    inferFeedbackKinds({ tag: "Question", title: "How do referrals work?" }),
    [],
  );
});
