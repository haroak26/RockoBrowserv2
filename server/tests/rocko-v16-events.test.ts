import assert from "node:assert/strict";
import test from "node:test";
import type { RockoV16Event } from "@shared/rocko-v16/events";
import {
  activeTask,
  applyV16Event,
  createTurnView,
  reduceV16Events,
  turnTaskCount,
} from "../../client/src/pages/chat/v16/turnMachine";
import {
  commentaryText,
  sanitizeReasoning,
  sanitizeText,
  stepDisplay,
  taskTitle,
} from "../lib/rocko/v16/display";

function event(seq: number, body: Omit<RockoV16Event, "seq">): RockoV16Event {
  return { ...body, seq } as RockoV16Event;
}

const trace: RockoV16Event[] = [
  event(1, {
    type: "turn.started",
    turnId: "turn_1",
    model: "deepseek-v4-1-flash-1017",
    lane: "work",
    reasoningEffort: "high",
    startedAt: 1_000,
  }),
  event(2, { type: "phase", phase: "planning" }),
  event(3, {
    type: "tasks.planned",
    tasks: [
      { id: "task-1", index: 1, title: "Find the event on your calendar" },
      { id: "task-2", index: 2, title: "Add Sam as an attendee" },
    ],
  }),
  event(4, { type: "phase", phase: "working" }),
  event(5, { type: "commentary.started", id: "c1", startedAt: 1_100 }),
  event(6, { type: "commentary.delta", id: "c1", delta: "I’ll find the event first." }),
  event(7, { type: "commentary.completed", id: "c1", text: "I’ll find the event first." }),
  event(8, {
    type: "task.started",
    task: {
      id: "task-1",
      index: 1,
      title: "Find the event on your calendar",
      status: "running",
      startedAt: 1_200,
      steps: [],
    },
  }),
  event(9, {
    type: "reasoning.started",
    id: "r1",
    phase: "task",
    taskId: "task-1",
    startedAt: 1_200,
  }),
  event(10, { type: "reasoning.delta", id: "r1", delta: "Need the calendar action." }),
  event(11, { type: "reasoning.completed", id: "r1", durationMs: 300 }),
  event(12, {
    type: "step.started",
    step: {
      id: "s1",
      taskId: "task-1",
      kind: "read",
      display: { title: "Reading events from your calendar" },
      status: "running",
      startedAt: 1_300,
    },
  }),
  event(13, {
    type: "step.completed",
    id: "s1",
    taskId: "task-1",
    status: "done",
    display: { title: "Reading events from your calendar", titleDone: "Read events from your calendar" },
    evidence: [{ kind: "id", label: "Event", value: "evt_1" }],
  }),
  event(14, {
    type: "task.completed",
    id: "task-1",
    status: "done",
    durationMs: 900,
    summary: "Event found",
    evidence: [{ kind: "id", label: "Event", value: "evt_1" }],
  }),
  event(15, { type: "commentary.started", id: "c2", taskId: "task-1", startedAt: 2_200 }),
  event(16, { type: "commentary.delta", id: "c2", delta: "Found it — Thursday at 3:00pm." }),
  event(17, {
    type: "commentary.completed",
    id: "c2",
    text: "Found it — Thursday at 3:00pm.",
  }),
  event(18, {
    type: "task.started",
    task: {
      id: "task-2",
      index: 2,
      title: "Add Sam as an attendee",
      status: "running",
      startedAt: 2_300,
      steps: [],
    },
  }),
  event(19, {
    type: "action.confirmation_required",
    action: {
      id: "gate-1",
      taskId: "task-2",
      stepId: "s2",
      capabilityId: "add_attendee",
      display: { title: "Add Sam to the event" },
      fields: [{ label: "Attendee", value: "sam@example.com" }],
      risk: "write_external",
    },
  }),
  event(20, { type: "action.confirmed", id: "gate-1" }),
  event(21, {
    type: "step.started",
    step: {
      id: "s2",
      taskId: "task-2",
      kind: "action",
      display: { title: "Adding Sam to the event" },
      status: "running",
      startedAt: 2_400,
    },
  }),
  event(22, {
    type: "step.completed",
    id: "s2",
    taskId: "task-2",
    status: "done",
    display: { title: "Adding Sam", titleDone: "Added Sam" },
    evidence: [{ kind: "recipient", label: "Recipient", value: "sam@example.com" }],
  }),
  event(23, {
    type: "task.completed",
    id: "task-2",
    status: "done",
    durationMs: 700,
    summary: "Attendee added",
  }),
  event(24, { type: "phase", phase: "answering" }),
  event(25, { type: "answer.started" }),
  event(26, { type: "answer.delta", delta: "Done — I added Sam" }),
  event(27, { type: "answer.delta", delta: " to the event on Thursday at 3:00pm." }),
  event(28, {
    type: "answer.completed",
    text: "Done — I added Sam to the event on Thursday at 3:00pm.",
    citations: [],
    verification: "verified",
  }),
  event(29, {
    type: "turn.completed",
    status: "done",
    tasks: { total: 2, done: 2, failed: 0, skipped: 0 },
    durationMs: 14_000,
  }),
];

test("canonical trace reduces into ordered tasks and commentary", () => {
  const view = reduceV16Events(trace);
  assert.equal(view.lane, "work");
  assert.equal(view.model, "deepseek-v4-1-flash-1017");
  assert.equal(turnTaskCount(view), 2);
  assert.deepEqual(
    view.work.map((item) => `${item.kind}:${item.id}`),
    ["commentary:c1", "task:task-1", "commentary:c2", "task:task-2"],
  );
  assert.equal(view.tasks["task-1"].status, "done");
  assert.equal(view.tasks["task-1"].steps.length, 1);
  assert.equal(view.tasks["task-1"].steps[0].display.titleDone, "Read events from your calendar");
  assert.equal(view.tasks["task-1"].reasoning.length, 1);
  assert.match(view.tasks["task-1"].reasoning[0].text, /calendar action/);
  assert.equal(view.tasks["task-2"].status, "done");
  assert.equal(view.tasks["task-2"].steps[0].evidence[0].value, "sam@example.com");
  assert.equal(view.confirmation, undefined);
  assert.equal(view.answer.text, "Done — I added Sam to the event on Thursday at 3:00pm.");
  assert.equal(view.answer.streaming, false);
  assert.equal(view.answer.verification, "verified");
  assert.equal(view.completed?.status, "done");
  assert.equal(view.completed?.tasks?.done, 2);
});

test("the answer never becomes commentary and commentary never becomes the answer", () => {
  const view = reduceV16Events(trace);
  const commentary = Object.values(view.commentary).map((item) => item.text);
  assert.equal(commentary.length, 2);
  assert.ok(!commentary.some((text) => /Added Sam/.test(text)));
  assert.ok(!view.answer.text.includes("I’ll find the event first."));
  assert.ok(!view.answer.text.includes("Found it — Thursday"));
});

test("replay is idempotent for duplicate lifecycle events", () => {
  const once = reduceV16Events(trace);
  const twice = reduceV16Events([...trace, trace[7], trace[11], trace[7]]);
  assert.deepEqual(
    twice.work.map((item) => `${item.kind}:${item.id}`),
    once.work.map((item) => `${item.kind}:${item.id}`),
  );
  assert.equal(twice.tasks["task-1"].steps.length, 1);
  assert.equal(twice.tasks["task-2"].steps.length, 1);
});

test("unknown events are ignored", () => {
  const view = reduceV16Events([
    ...trace.slice(0, 3),
    { type: "future.event", seq: 4 } as unknown as RockoV16Event,
  ]);
  assert.equal(view.plannedTasks.length, 2);
  assert.equal(Object.keys(view.tasks).length, 0);
});

test("activeTask tracks running and paused tasks", () => {
  const view = reduceV16Events(trace.slice(0, 19));
  const active = activeTask(view);
  assert.ok(active);
  assert.equal(active?.id, "task-2");
  assert.equal(active?.status, "awaiting_confirmation");
  assert.equal(view.confirmation?.id, "gate-1");

  const applied = applyV16Event(view, {
    type: "input.required",
    input: {
      id: "gate-2",
      taskId: "task-2",
      stepId: "s2",
      capabilityId: "add_attendee",
      display: { title: "When should it happen?" },
      fields: [{ name: "date", label: "Date", type: "date", required: true }],
    },
    seq: 99,
  });
  assert.equal(applied.input?.fields[0].label, "Date");
  const resumed = applyV16Event(applied, {
    type: "step.updated",
    id: "s2",
    taskId: "task-2",
    status: "running",
    seq: 100,
  });
  assert.equal(resumed.input, undefined);
  assert.equal(resumed.tasks["task-2"].status, "running");
});

test("display sanitizers strip raw provider names", () => {
  const raw =
    "Calling COMPOSIO_GMAIL_SEND_EMAIL via mcp_GOOGLECALENDAR_list_events with {\"type\":\"object\"}";
  const clean = sanitizeText(raw);
  assert.ok(!/COMPOSIO_|mcp_|GOOGLECALENDAR_/.test(clean));
  assert.match(clean, /connected app/);
  assert.ok(!/COMPOSIO_|mcp_/.test(sanitizeReasoning(raw)));
  assert.ok(!/COMPOSIO_|mcp_/.test(commentaryText(raw, 600)));
  assert.ok(!/mcp_/.test(taskTitle("mcp_GITHUB_create_issue")));
  assert.ok(!/mcp_/.test(stepDisplay({ title: "mcp_SLACK_post_message" }).title));
});

test("taskTitle is a clean, capped user-facing title", () => {
  assert.equal(taskTitle("  find the   event on your calendar. "), "Find the event on your calendar");
  assert.equal(taskTitle(""), "Handle the request");
  assert.ok(taskTitle("x".repeat(140)).length <= 80);
});
