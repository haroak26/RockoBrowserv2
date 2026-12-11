import assert from "node:assert/strict";
import test from "node:test";
import { detectRequiredComposioToolkits } from "../lib/composio";
import { nextRoutineRun } from "../lib/rocko/routines";

function routine(overrides: {
  schedule: "daily" | "weekdays" | "weekly";
  time: string;
  createdAt?: string;
  timeZone?: string;
}) {
  return {
    schedule: overrides.schedule,
    time: overrides.time,
    timeZone: overrides.timeZone ?? "UTC",
    createdAt: overrides.createdAt ?? "2026-11-22T09:00:00.000Z",
  };
}

test("daily routines run at the next local occurrence", () => {
  const from = new Date("2026-11-22T08:30:00.000Z");
  const next = nextRoutineRun(routine({ schedule: "daily", time: "09:00" }), from);
  assert.equal(next.toISOString(), "2026-11-22T09:00:00.000Z");

  const later = new Date("2026-11-22T10:30:00.000Z");
  const tomorrow = nextRoutineRun(routine({ schedule: "daily", time: "09:00" }), later);
  assert.equal(tomorrow.toISOString(), "2026-11-23T09:00:00.000Z");
});

test("weekday routines skip the weekend", () => {
  const saturday = new Date("2026-11-21T10:00:00.000Z");
  const next = nextRoutineRun(routine({ schedule: "weekdays", time: "09:00" }), saturday);
  assert.equal(next.toISOString(), "2026-11-23T09:00:00.000Z");
});

test("weekly routines stay on their creation weekday", () => {
  const from = new Date("2026-11-22T10:00:00.000Z"); // Sunday
  const next = nextRoutineRun(
    routine({
      schedule: "weekly",
      time: "09:00",
      createdAt: "2026-11-15T09:00:00.000Z", // Sunday
    }),
    from,
  );
  assert.equal(next.toISOString(), "2026-11-29T09:00:00.000Z");
});

test("routine requirements map app language to toolkits", () => {
  assert.deepEqual(
    detectRequiredComposioToolkits("Summarize unread inbox emails and add a task list"),
    ["gmail", "googletasks"],
  );
  assert.deepEqual(
    detectRequiredComposioToolkits("Post the launch thread on Twitter and Reddit"),
    ["twitter", "reddit"],
  );
  assert.deepEqual(
    detectRequiredComposioToolkits("Find directions to the nearest coffee shop"),
    ["google_maps"],
  );
  assert.deepEqual(detectRequiredComposioToolkits("Write a haiku about rain"), []);
});
