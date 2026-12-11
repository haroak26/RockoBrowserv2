import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDailyStackNewsletter,
  buildWeeklyStackNewsletter,
} from "@shared/newsletter";
import type { FeaturedLaunch } from "@shared/featured";

const launch = (overrides: Partial<FeaturedLaunch>): FeaturedLaunch => ({
  id: "11111111-1111-4111-8111-111111111111",
  waitlistId: "22222222-2222-4222-8222-222222222222",
  waitlistName: "Private beta",
  waitlistSlug: "private-beta",
  workspaceName: "Acme",
  workspaceSlug: "acme",
  workspaceLogoUrl: null,
  imageUrls: [],
  title: "Acme Beta",
  description: "A calmer way to ship early-access products.",
  usersNeeded: 500,
  joined: 420,
  votes: 120,
  comments: 3,
  createdAt: "2026-11-03T09:00:00.000Z",
  ...overrides,
});

test("daily Stack newsletter uses fixed sections and a week recap", () => {
  const friday = new Date("2026-11-06T12:00:00.000Z");
  const template = buildDailyStackNewsletter(
    [
      launch({ id: "11111111-1111-4111-8111-111111111101", title: "Acme Beta" }),
      launch({
        id: "11111111-1111-4111-8111-111111111102",
        title: "Orbit",
        workspaceName: "Orbit Labs",
        votes: 200,
      }),
    ],
    friday,
  );

  assert.match(template.subject, /^Today on WaitBase/);
  assert.match(template.html, /New launches/);
  assert.match(template.html, /Closing soon/);
  assert.match(template.html, /Week recap/);
  assert.doesNotMatch(template.html, /Weekend recap/);
  assert.match(template.text, /Acme Beta/);
  assert.match(template.text, /Orbit Labs/);
});

test("weekly Stack newsletter is a top 10 template", () => {
  const template = buildWeeklyStackNewsletter(
    [launch({ id: "11111111-1111-4111-8111-111111111201" })],
    new Date("2026-11-06T12:00:00.000Z"),
  );

  assert.match(template.subject, /^This week on WaitBase/);
  assert.match(template.html, /Top 10 this week/);
  assert.match(template.text, /Acme \/ Private beta/);
});
