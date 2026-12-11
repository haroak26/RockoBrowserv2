import assert from "node:assert/strict";
import test from "node:test";
import {
  nextPlannedTask,
  normalizePlan,
  parseTaskAdd,
  parseTaskComplete,
  planTasksFromDrafts,
  taskAddSpec,
  taskCompleteSpec,
  taskPlanSpec,
  validatePlanArgs,
} from "../lib/rocko/v16/tasks/schema";
import {
  addStep,
  closeTask,
  completionError,
  createTaskState,
  finishStep,
  openTasks,
  startTask,
  taskCounts,
  taskLedger,
} from "../lib/rocko/v16/tasks/controller";
import type { TaskStep } from "../lib/rocko/v16/tasks/types";

function draft(title: string, goal = "goal", doneWhen = "done") {
  return { title, goal, done_when: doneWhen };
}

function step(overrides: Partial<TaskStep> = {}): TaskStep {
  return {
    id: "step-1",
    taskId: "task-1",
    kind: "action",
    display: { title: "Doing it", titleDone: "Did it" },
    status: "done",
    evidence: [],
    ...overrides,
  };
}

test("normalizePlan sanitizes titles and dedupes", () => {
  const plan = normalizePlan(
    {
      tasks: [
        draft("Find the event on your calendar"),
        draft("Find the event on your calendar"),
        draft("mcp_GOOGLECALENDAR_list_events"),
      ],
    },
    8,
  );
  assert.ok(plan);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].title, "Find the event on your calendar");
  assert.ok(!/mcp_|GOOGLECALENDAR_/i.test(plan[1].title));
});

test("normalizePlan caps the task list", () => {
  const tasks = Array.from({ length: 12 }, (_, index) => draft(`Task number ${index + 1}`));
  const plan = normalizePlan({ tasks }, 8);
  assert.ok(plan);
  assert.equal(plan.length, 8);
});

test("normalizePlan rejects empty, malformed and runaway plans", () => {
  assert.equal(normalizePlan({ tasks: [] }, 8), null);
  assert.equal(normalizePlan({ tasks: [{ title: "" }] }, 8), null);
  assert.equal(normalizePlan({ nope: true }, 8), null);
  assert.notEqual(validatePlanArgs({ tasks: [{ title: "One task", goal: "g" }] }), null);
  assert.equal(
    validatePlanArgs({ tasks: [{ title: "One task", goal: "g", done_when: "d" }] }),
    null,
  );
});

test("planTasksFromDrafts assigns stable ids and falls back to one task", () => {
  const planned = planTasksFromDrafts(
    [draft("Find the event", "search", "event found")],
    "Add Sam to the event",
  );
  assert.deepEqual(
    planned.map((task) => ({ id: task.id, index: task.index, title: task.title })),
    [{ id: "task-1", index: 1, title: "Find the event" }],
  );

  const fallback = planTasksFromDrafts([], "Add Sam to the event with Maya");
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].id, "task-1");
  assert.match(fallback[0].title, /Add Sam/);

  const next = nextPlannedTask([draft("Second task")], 2);
  assert.equal(next.id, "task-2");
  assert.equal(next.index, 2);
});

test("task control schemas are strict and reject malformed input", () => {
  assert.equal(taskPlanSpec.function.strict, true);
  assert.equal(taskAddSpec.function.strict, true);
  assert.equal(taskCompleteSpec.function.name, "task_complete");

  const good = parseTaskComplete({
    status: "done",
    summary: "Event found",
    handoff: "Found it.",
  });
  assert.equal(good.ok, true);
  assert.equal(good.ok && good.value.status, "done");

  assert.equal(parseTaskComplete({ status: "maybe", summary: "x" }).ok, false);
  assert.equal(parseTaskComplete({ status: "done" }).ok, false);
  assert.equal(parseTaskAdd({ title: "", goal: "g", done_when: "d" }).ok, false);
  assert.equal(
    parseTaskAdd({ title: "mcp_GMAIL_send_email", goal: "g", done_when: "d" }).ok,
    true,
  );
});

test("completion validation accepts reads and verified writes", () => {
  const state = createTaskState({
    id: "task-1",
    index: 1,
    title: "Find the event",
    goal: "search",
    doneWhen: "event found",
  });
  startTask(state);
  assert.match(completionError(state, "done") ?? "", /no actions/i);

  addStep(
    state,
    step({
      kind: "read",
      risk: "read",
      evidence: [{ kind: "id", label: "Event", value: "evt_123" }],
    }),
  );
  assert.equal(completionError(state, "done"), null);

  addStep(
    state,
    step({
      id: "write-1",
      risk: "write_external",
      capabilityId: "builtin:create_event",
      evidence: [{ kind: "id", label: "Event", value: "evt_123" }],
    }),
  );
  assert.equal(completionError(state, "done"), null);
});

test("completion validation blocks unverified or failed writes", () => {
  const state = createTaskState({
    id: "task-1",
    index: 1,
    title: "Add Sam",
    goal: "invite",
    doneWhen: "Sam is on the event",
  });
  startTask(state);
  addStep(state, step({ id: "write-1", risk: "write_external", capabilityId: "cap" }));
  assert.match(completionError(state, "done") ?? "", /no verifiable result/i);

  addStep(
    state,
    step({
      id: "write-2",
      risk: "write_external",
      capabilityId: "other",
      status: "error",
      evidence: [{ kind: "id", label: "Event", value: "evt_1" }],
    }),
  );
  assert.match(completionError(state, "done") ?? "", /did not complete|no verifiable result/i);
  assert.equal(completionError(state, "failed"), null);
});

test("completion validation blocks running steps and paused tasks", () => {
  const state = createTaskState({
    id: "task-1",
    index: 1,
    title: "Read the file",
    goal: "read",
    doneWhen: "file read",
  });
  startTask(state);
  const running = step({ status: "running", kind: "file" });
  addStep(state, running);
  assert.match(completionError(state, "done") ?? "", /still running/i);
  finishStep(running, { status: "done" });

  state.status = "awaiting_confirmation";
  assert.match(completionError(state, "done") ?? "", /waiting on the user/i);
});

test("task lifecycle counts and ledger stay consistent", () => {
  const first = createTaskState({
    id: "task-1",
    index: 1,
    title: "Find the event",
    goal: "search",
    doneWhen: "found",
  });
  const second = createTaskState({
    id: "task-2",
    index: 2,
    title: "Add Sam",
    goal: "invite",
    doneWhen: "added",
  });
  startTask(first);
  addStep(
    first,
    step({ evidence: [{ kind: "id", label: "Event", value: "evt_1" }] }),
  );
  closeTask(first, "done", "Event found");
  closeTask(second, "skipped", "Skipped");

  assert.deepEqual(taskCounts([first, second]), {
    total: 2,
    done: 1,
    failed: 0,
    skipped: 1,
  });
  assert.equal(openTasks([first, second]).length, 0);
  const ledger = taskLedger([first, second]);
  assert.match(ledger, /Find the event — done/);
  assert.match(ledger, /Skipped/);
  assert.match(ledger, /evt_1/);
});
