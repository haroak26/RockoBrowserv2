import assert from "node:assert/strict";
import test from "node:test";
import type { RockoV16Event } from "@shared/rocko-v16/events";
import {
  applyV16Event,
  createTurnView,
  type TurnV16View,
} from "../../client/src/pages/chat/v16/turnMachine";
import {
  directReasoningLabel,
  taskStatusLabel,
  workHeaderLabel,
} from "../../client/src/pages/chat/v16/labels";

function apply(
  view: TurnV16View,
  seq: number,
  body: Omit<RockoV16Event, "seq">,
): TurnV16View {
  return applyV16Event(view, { ...body, seq } as RockoV16Event);
}

function planned(seq: number, count: number): TurnV16Event[] {
  return [
    {
      type: "tasks.planned",
      tasks: Array.from({ length: count }, (_, index) => ({
        id: `task-${index + 1}`,
        index: index + 1,
        title: `Task number ${index + 1}`,
      })),
      seq,
    } as RockoV16Event,
  ];
}

function startTask(seq: number, index: number): RockoV16Event {
  return {
    type: "task.started",
    task: {
      id: `task-${index}`,
      index,
      title: `Task number ${index}`,
      status: "running",
      startedAt: 1_000,
      steps: [],
    },
    seq,
  } as RockoV16Event;
}

function done(seq: number, taskCount: number, durationMs: number): RockoV16Event {
  return {
    type: "turn.completed",
    status: "done",
    tasks: {
      total: taskCount,
      done: taskCount,
      failed: 0,
      skipped: 0,
    },
    durationMs,
    seq,
  } as RockoV16Event;
}

test("work header follows planning, active and done grammar", () => {
  let view = createTurnView();
  view = apply(view, 1, {
    type: "turn.started",
    turnId: "turn_1",
    model: "deepseek-v4-1-flash-1017",
    lane: "work",
    reasoningEffort: "high",
    startedAt: 1_000,
  });
  assert.equal(workHeaderLabel(view, true), "Planning the work");

  view = apply(view, 2, { type: "phase", phase: "working" });
  for (const event of planned(3, 3)) view = applyV16Event(view, event);
  view = applyV16Event(view, startTask(4, 1));
  assert.equal(workHeaderLabel(view, true), "Working on task 1 of 3 · Task number 1");

  view = applyV16Event(view, {
    type: "task.completed",
    id: "task-1",
    status: "done",
    durationMs: 4_200,
    seq: 5,
  } as RockoV16Event);
  view = applyV16Event(view, startTask(6, 2));
  assert.equal(workHeaderLabel(view, true), "Working on task 2 of 3 · Task number 2");
  assert.equal(taskStatusLabel(view.tasks["task-1"].status), "Done");
});

test("work header reports counts, failures and fallback", () => {
  let view = createTurnView();
  view = apply(view, 1, {
    type: "turn.started",
    turnId: "turn_1",
    model: "deepseek-v4-1-flash-1017",
    fallbackModel: "mistral-medium-3-5",
    lane: "work",
    reasoningEffort: "high",
    startedAt: 1_000,
  });
  for (const event of planned(2, 1)) view = applyV16Event(view, event);
  view = applyV16Event(view, startTask(3, 1));
  view = applyV16Event(view, {
    type: "task.completed",
    id: "task-1",
    status: "done",
    durationMs: 4_000,
    seq: 4,
  } as RockoV16Event);
  view = applyV16Event(view, done(5, 1, 4_000));
  assert.equal(workHeaderLabel(view, false), "Worked for 4s · 1 task");

  let failed = createTurnView();
  failed = apply(failed, 1, {
    type: "turn.started",
    turnId: "turn_2",
    model: "deepseek-v4-1-flash-1017",
    lane: "work",
    reasoningEffort: "high",
    startedAt: 1_000,
  });
  for (const event of planned(2, 2)) failed = applyV16Event(failed, event);
  failed = applyV16Event(failed, startTask(3, 1));
  failed = applyV16Event(failed, {
    type: "task.completed",
    id: "task-1",
    status: "error",
    durationMs: 2_000,
    seq: 4,
  } as RockoV16Event);
  failed = applyV16Event(failed, {
    type: "task.started",
    task: {
      id: "task-2",
      index: 2,
      title: "Task number 2",
      status: "done",
      startedAt: 2_000,
      durationMs: 1_000,
      steps: [],
    },
    seq: 5,
  } as RockoV16Event);
  failed = applyV16Event(failed, {
    type: "turn.completed",
    status: "done",
    tasks: { total: 2, done: 1, failed: 1, skipped: 0 },
    durationMs: 14_000,
    seq: 6,
  } as RockoV16Event);
  assert.equal(workHeaderLabel(failed, false), "Worked for 14s · 2 tasks · 1 failed");
});

test("stopped and interrupted work never reads as active", () => {
  let view = createTurnView();
  view = apply(view, 1, {
    type: "turn.started",
    turnId: "turn_3",
    model: "deepseek-v4-1-flash-1017",
    lane: "work",
    reasoningEffort: "high",
    startedAt: 1_000,
  });
  for (const event of planned(2, 3)) view = applyV16Event(view, event);
  view = applyV16Event(view, startTask(3, 1));
  view = applyV16Event(view, {
    type: "turn.completed",
    status: "cancelled",
    durationMs: 3_000,
    seq: 4,
  } as RockoV16Event);
  assert.equal(workHeaderLabel(view, false), "Stopped after 3 tasks");

  const partial = applyV16Event(
    applyV16Event(createTurnView(), {
      type: "turn.started",
      turnId: "turn_4",
      model: "deepseek-v4-1-flash-1017",
      lane: "work",
      reasoningEffort: "high",
      startedAt: 1_000,
      seq: 1,
    } as RockoV16Event),
    startTask(2, 1),
  );
  assert.equal(workHeaderLabel(partial, false), "Stopped before finishing");
  assert.equal(workHeaderLabel(partial, true), "Working on it · Task number 1");
});

test("direct reasoning labels stay short", () => {
  assert.equal(directReasoningLabel(3_200), "Thought for 3s");
  assert.equal(directReasoningLabel(200), "Thought for a moment");
});
