import assert from "node:assert/strict";
import test from "node:test";
import type { RockoV16Event } from "@shared/rocko-v16/events";
import {
  compactV16Events,
  legacyStoredV16Turn,
  replayV16Turn,
  settleV16Turn,
  storedV16Turn,
} from "../../client/src/pages/chat/v16/storage";
import {
  applyV16Event,
  createTurnView,
  reduceV16Events,
} from "../../client/src/pages/chat/v16/turnMachine";

function event(seq: number, body: Omit<RockoV16Event, "seq">): RockoV16Event {
  return { ...body, seq } as RockoV16Event;
}

function turn(): RockoV16Event[] {
  return [
    event(1, {
      type: "turn.started",
      turnId: "turn_1",
      model: "deepseek-v4-1-flash-1017",
      lane: "work",
      reasoningEffort: "high",
      startedAt: 1,
    }),
    event(2, { type: "tasks.planned", tasks: [{ id: "task-1", index: 1, title: "Do the work" }] }),
    event(3, {
      type: "task.started",
      task: { id: "task-1", index: 1, title: "Do the work", status: "running", steps: [] },
    }),
    event(4, { type: "reasoning.started", id: "r1", phase: "task", taskId: "task-1", startedAt: 2 }),
    ...Array.from({ length: 40 }, (_, index) =>
      event(5 + index, {
        type: "reasoning.delta",
        id: "r1",
        delta: "x".repeat(1_000),
      }),
    ),
    event(46, { type: "reasoning.completed", id: "r1", durationMs: 100 }),
    event(47, {
      type: "step.started",
      step: {
        id: "s1",
        taskId: "task-1",
        kind: "search",
        display: { title: "Checking" },
        status: "running",
      },
    }),
    event(48, {
      type: "step.completed",
      id: "s1",
      taskId: "task-1",
      status: "done",
      display: { title: "Checking", titleDone: "Checked" },
      evidence: [{ kind: "id", label: "Ref", value: "ref_1" }],
    }),
    event(49, {
      type: "commentary.started",
      id: "c1",
      startedAt: 3,
    }),
    ...Array.from({ length: 30 }, (_, index) =>
      event(50 + index, {
        type: "commentary.delta",
        id: "c1",
        delta: "y".repeat(1_000),
      }),
    ),
    event(80, { type: "commentary.completed", id: "c1", text: "Done with the first pass." }),
    event(81, {
      type: "task.completed",
      id: "task-1",
      status: "done",
      durationMs: 100,
      summary: "Finished",
      evidence: [{ kind: "id", label: "Ref", value: "ref_1" }],
    }),
    event(82, { type: "answer.started" }),
    event(83, { type: "answer.delta", delta: "Here is the answer." }),
    event(84, {
      type: "answer.completed",
      text: "Here is the answer.",
      citations: [],
      verification: "verified",
    }),
    event(85, {
      type: "turn.completed",
      status: "done",
      tasks: { total: 1, done: 1, failed: 0, skipped: 0 },
      durationMs: 100,
    }),
  ];
}

test("compaction trims reasoning and commentary deltas first", () => {
  const events = turn();
  const compact = compactV16Events(events, 24_000);
  assert.ok(JSON.stringify(compact).length <= 24_000);
  assert.ok(!compact.some((entry) => entry.type === "reasoning.delta"));
  assert.ok(!compact.some((entry) => entry.type === "commentary.delta"));
  assert.equal(compact[0].type, "turn.started");
  assert.equal(compact[compact.length - 1].type, "turn.completed");
  assert.ok(compact.some((entry) => entry.type === "task.completed"));
  assert.ok(compact.some((entry) => entry.type === "commentary.completed"));
  assert.ok(compact.some((entry) => entry.type === "answer.completed"));
});

test("compacted logs still replay into the same visible shape", () => {
  const compact = compactV16Events(turn(), 24_000);
  const view = reduceV16Events(compact);
  assert.equal(view.tasks["task-1"].status, "done");
  assert.equal(view.tasks["task-1"].steps[0].evidence[0].value, "ref_1");
  assert.equal(view.commentary.c1?.text, "Done with the first pass.");
  assert.equal(view.answer.text, "Here is the answer.");
});

test("a tiny budget keeps the turn boundaries", () => {
  const compact = compactV16Events(turn(), 900);
  const view = reduceV16Events(compact);
  assert.equal(compact[0].type, "turn.started");
  assert.equal(compact[compact.length - 1].type, "turn.completed");
  assert.equal(view.lane, "work");
});

test("stored turn carries the final answer", () => {
  const events = turn();
  const view = reduceV16Events(events);
  const stored = storedV16Turn(view, events, "");
  assert.equal(stored.turnId, "turn_1");
  assert.equal(stored.answer, "Here is the answer.");
  assert.equal(replayV16Turn(stored).answer.text, "Here is the answer.");
});

test("legacy messages replay as answer-only direct turns", () => {
  const stored = legacyStoredV16Turn("m-1", "Old answer text.", 1_000);
  const view = replayV16Turn(stored);
  assert.equal(view.lane, "direct");
  assert.equal(view.work.length, 0);
  assert.equal(view.answer.text, "Old answer text.");
  assert.equal(view.answer.verification, "unverified");
});

test("phase transitions follow the event order", () => {
  const events = [
    event(1, {
      type: "turn.started",
      turnId: "turn_2",
      model: "deepseek-v4-1-flash-1017",
      lane: "work",
      reasoningEffort: "high",
      startedAt: 1,
    }),
    event(2, { type: "phase", phase: "planning" }),
    event(3, { type: "phase", phase: "working" }),
    event(4, { type: "phase", phase: "answering" }),
    event(5, { type: "answer.started" }),
    event(6, { type: "answer.completed", text: "Final.", citations: [], verification: "unverified" }),
    event(7, { type: "turn.completed", status: "done", durationMs: 5 }),
  ];
  let view = createTurnView();
  const phases: string[] = [];
  for (const entry of events) {
    view = applyV16Event(view, entry);
    phases.push(view.phase);
  }
  assert.deepEqual(phases, ["planning", "planning", "working", "answering", "answering", "answering", "done"]);
  assert.equal(view.answer.streaming, false);
});

test("an interrupted turn settles into a cancelled, non-spinning log", () => {
  const partial = turn().filter((entry) => entry.seq <= 49);
  const view = reduceV16Events(partial);
  assert.equal(view.tasks["task-1"].status, "running");
  const settled = settleV16Turn(partial, view, "cancelled");
  assert.equal(settled.view.completed?.status, "cancelled");
  assert.equal(settled.view.tasks["task-1"].status, "cancelled");
  assert.equal(settled.view.tasks["task-1"].steps[0].status, "done");
  const replayed = reduceV16Events(settled.events);
  assert.equal(replayed.completed?.status, "cancelled");
  assert.equal(replayed.tasks["task-1"].steps[0].status, "done");
});

test("settling is a no-op for a completed turn", () => {
  const events = turn();
  const view = reduceV16Events(events);
  const settled = settleV16Turn(events, view);
  assert.equal(settled.events, events);
  assert.equal(settled.view.completed?.status, "done");
});
