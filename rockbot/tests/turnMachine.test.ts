import assert from "node:assert/strict";
import test from "node:test";
import type { RockbotEvent, RockbotEventBody } from "../../shared/rockbot/events";
import {
  applyRockbotEvent,
  createRockbotView,
  reduceRockbotEvents,
  type RockbotTurnView,
} from "../../client/src/pages/chat/rockbot/turnMachine";
import {
  replayRockbotTurn,
  storedRockbotTurn,
} from "../../client/src/pages/chat/rockbot/storage";

let seq = 0;

function event(body: RockbotEventBody, taskId: string | null = null): RockbotEvent {
  seq += 1;
  return {
    ...body,
    id: `e${seq}`,
    sessionId: "s",
    turnId: "t",
    taskId,
    seq,
    ts: seq,
  } as RockbotEvent;
}

function reduce(events: RockbotEvent[]): RockbotTurnView {
  return reduceRockbotEvents(events);
}

test("transition commentary renders exactly between the two task cards", () => {
  const view = reduce([
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [
          { id: "t1", title: "First", depends_on: [], tools_hint: [] },
          { id: "t2", title: "Second", depends_on: ["t1"], tools_hint: [] },
        ],
      },
    }),
    event({ type: "commentary", data: { text: "Opening.", kind: "opening" } }),
    event({
      type: "task_status",
      data: { taskId: "t1", index: 1, title: "First", status: "running" },
    }),
    event({
      type: "tool_call",
      data: { callId: "c1", tool: "read", args: { path: "a" }, taskId: "t1" },
    }, "t1"),
    event({
      type: "tool_result",
      data: {
        callId: "c1",
        tool: "read",
        ok: true,
        output: "A",
        truncated: false,
        durationMs: 5,
        taskId: "t1",
      },
    }, "t1"),
    event({
      type: "task_status",
      data: {
        taskId: "t1",
        index: 1,
        title: "First",
        status: "done",
        summary: "Found A.",
        durationMs: 10,
      },
    }),
    event({
      type: "commentary",
      data: {
        text: "A was found. Now checking B.",
        kind: "transition",
        from_task: "t1",
        to_task: "t2",
        streamId: "trans",
        streaming: true,
      },
    }),
    event({
      type: "commentary_delta",
      data: { streamId: "trans", delta: "", kind: "transition" },
    }),
    event({
      type: "task_status",
      data: { taskId: "t2", index: 2, title: "Second", status: "running" },
    }),
    event({
      type: "final",
      data: { text: "Done." },
    }),
  ]);
  const order = view.timeline.map((item) => item.id);
  const first = order.indexOf("t1");
  const transition = order.findIndex(
    (id) => view.commentary[id]?.kind === "transition",
  );
  const second = order.indexOf("t2");
  assert.ok(first >= 0 && transition > first && second > transition);
  assert.equal(view.tasks.t1?.status, "done");
  assert.equal(view.tasks.t2?.status, "running");
  assert.equal(view.tasks.t1?.tools.c1?.output, "A");
});

test("parallel tasks run together with an aside between their cards", () => {
  const view = reduce([
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [
          { id: "t1", title: "Search Gmail", depends_on: [], tools_hint: [] },
          { id: "t2", title: "Check the calendar", depends_on: [], tools_hint: [] },
        ],
      },
    }),
    event({
      type: "commentary",
      data: { text: "I'll check both at the same time.", kind: "opening" },
    }),
    event({
      type: "task_status",
      data: { taskId: "t1", index: 1, title: "Search Gmail", status: "running" },
    }),
    event({
      type: "commentary",
      data: {
        text: "Meanwhile, I'll check the calendar.",
        kind: "aside",
        to_task: "t2",
      },
    }),
    event({
      type: "task_status",
      data: {
        taskId: "t2",
        index: 2,
        title: "Check the calendar",
        status: "running",
      },
    }),
  ]);
  const order = view.timeline.map((item) =>
    item.kind === "commentary" ? `commentary:${view.commentary[item.id]?.kind}` : item.id,
  );
  assert.deepEqual(order, [
    "commentary:opening",
    "t1",
    "commentary:aside",
    "t2",
  ]);
  assert.equal(view.tasks.t1?.status, "running");
  assert.equal(view.tasks.t2?.status, "running");
});

test("streaming commentary updates one entry instead of duplicating", () => {
  const streaming = event({
    type: "commentary",
    data: {
      text: "",
      kind: "opening",
      streamId: "open",
      streaming: true,
    },
  });
  const view = reduce([
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    streaming,
    event({
      type: "commentary_delta",
      data: { streamId: "open", delta: "Hello ", kind: "opening" },
    }),
    event({
      type: "commentary_delta",
      data: { streamId: "open", delta: "there.", kind: "opening" },
    }),
    event({
      type: "commentary",
      data: {
        text: "Hello there.",
        kind: "opening",
        streamId: "open",
        streaming: false,
      },
    }),
  ]);
  assert.equal(view.timeline.filter((item) => item.kind === "commentary").length, 1);
  const entry = Object.values(view.commentary)[0];
  assert.equal(entry?.text, "Hello there.");
  assert.equal(entry?.streaming, false);
});

test("permission and user input cards clear when their decision arrives", () => {
  const base = [
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [{ id: "t1", title: "Send", depends_on: [], tools_hint: [] }],
      },
    }),
    event({
      type: "task_status",
      data: { taskId: "t1", index: 1, title: "Send", status: "running" },
    }),
  ];
  const permission = event({
    type: "permission_request",
    data: {
      id: "p1",
      callId: "c1",
      tool: "mail__send",
      args: { to: "a@b.c" },
      reason: "Send mail",
      risk: "external",
      taskId: "t1",
    },
  });
  const input = event({
    type: "user_input_request",
    data: {
      id: "u1",
      callId: "c2",
      question: "Which file?",
      options: ["a", "b"],
    },
  });
  const withCards = reduce([...base, permission, input]);
  assert.equal(withCards.permission?.id, "p1");
  assert.equal(withCards.inputRequest?.id, "u1");
  const cleared = reduce([
    ...base,
    permission,
    input,
    event({
      type: "permission_decision",
      data: { id: "p1", callId: "c1", decision: "allow_once" },
    }),
    event({ type: "user_input_response", data: { id: "u1", answer: "a" } }),
  ]);
  assert.equal(cleared.permission, undefined);
  assert.equal(cleared.inputRequest, undefined);
});

test("opening commentary is placed before the task skeleton even when emitted after plan", () => {
  const view = reduce([
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [
          { id: "t1", title: "First", depends_on: [], tools_hint: [] },
          { id: "t2", title: "Second", depends_on: ["t1"], tools_hint: [] },
        ],
      },
    }),
    event({
      type: "commentary",
      data: { text: "I'll start with the calendar.", kind: "opening" },
    }),
  ]);
  const firstCommentary = view.timeline[0];
  assert.equal(firstCommentary?.kind, "commentary");
  assert.equal(view.timeline[1]?.id, "t1");
  assert.equal(view.timeline[2]?.id, "t2");
});

test("stored turns synthesize a final answer when the stream ended without one", () => {
  const events = [
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [{ id: "t1", title: "Check", depends_on: [], tools_hint: [] }],
      },
    }),
    event({
      type: "task_status",
      data: {
        taskId: "t1",
        index: 1,
        title: "Check",
        status: "done",
        summary: "A decline arrived.",
      },
    }),
    event({ type: "turn_end", data: { status: "done", durationMs: 10 } }),
  ];
  const view = reduceRockbotEvents(events);
  const stored = storedRockbotTurn(view, events, "Yes, they replied.");
  const replayed = replayRockbotTurn(stored);
  assert.equal(replayed.answer.text, "Yes, they replied.");
  assert.ok(stored.events.some((entry) => entry.type === "final"));
});

test("a final that duplicates earlier narration is repaired from the last outcome note", () => {
  const view = reduce([
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [{ id: "t1", title: "Check email", depends_on: [], tools_hint: [] }],
      },
    }),
    event({
      type: "task_status",
      data: { taskId: "t1", index: 1, title: "Check email", status: "running" },
    }),
    event(
      {
        type: "commentary",
        data: {
          text: "I'll check the inbox for any reply.",
          kind: "note",
          streaming: false,
        },
      },
      "t1",
    ),
    event(
      {
        type: "commentary",
        data: {
          text: "Yes — they replied and declined the invitation.",
          kind: "note",
          streaming: false,
        },
      },
      "t1",
    ),
    event({ type: "final", data: { text: "I'll check the inbox for any reply." } }),
    event({ type: "turn_end", data: { status: "done", durationMs: 10 } }),
  ]);
  assert.match(view.answer.text, /they replied and declined/);
});

test("replanned tasks replace their superseded cards instead of duplicating them", () => {
  const view = reduce([
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [
          { id: "t1", title: "Research the topic", depends_on: [], tools_hint: [] },
          { id: "t2", title: "Write the long draft", depends_on: ["t1"], tools_hint: [] },
        ],
      },
    }),
    event({
      type: "task_status",
      data: {
        taskId: "t2",
        index: 2,
        title: "Write the long draft",
        status: "failed",
        error: "The task reached its step budget after 24 steps.",
      },
    }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        replanned: true,
        replaces: ["t2"],
        tasks: [
          { id: "t1", title: "Research the topic", depends_on: [], tools_hint: [] },
          { id: "t2_r2", title: "Continue the long draft", depends_on: [], tools_hint: [] },
        ],
      },
    }),
  ]);
  assert.deepEqual(view.taskOrder, ["t1", "t2_r2"]);
  assert.equal(view.tasks.t2, undefined);
  assert.equal(view.tasks.t2_r2?.title, "Continue the long draft");
  assert.equal(
    view.timeline.filter((item) => item.kind === "task" && item.id === "t2").length,
    0,
  );
});

test("tool previews upgrade to real tool rows and cancelled previews disappear", () => {
  const base = [
    event({ type: "turn_start", data: { model: "m", startedAt: 1 } }),
    event({
      type: "plan",
      data: {
        needs_tools: true,
        tasks: [{ id: "t1", title: "Read", depends_on: [], tools_hint: ["read"] }],
      },
    }),
    event({
      type: "task_status",
      data: { taskId: "t1", index: 1, title: "Read", status: "running" },
    }),
  ];
  const preview = event(
    {
      type: "tool_preview",
      data: { callId: "c1", tool: "read", taskId: "t1" },
    },
    "t1",
  );
  const preparing = reduce([...base, preview]);
  assert.equal(preparing.tasks.t1?.tools.c1?.status, "preparing");
  assert.equal(preparing.tasks.t1?.entries.length, 1);

  const running = reduce([
    ...base,
    preview,
    event(
      {
        type: "tool_call",
        data: { callId: "c1", tool: "read", args: { path: "a.txt" }, taskId: "t1" },
      },
      "t1",
    ),
  ]);
  assert.equal(running.tasks.t1?.tools.c1?.status, "running");
  assert.deepEqual(running.tasks.t1?.tools.c1?.args, { path: "a.txt" });
  assert.equal(running.tasks.t1?.entries.length, 1);

  const cancelled = reduce([
    ...base,
    preview,
    event(
      { type: "tool_preview_end", data: { callId: "c1", cancelled: true } },
      "t1",
    ),
  ]);
  assert.equal(cancelled.tasks.t1?.tools.c1, undefined);
  assert.equal(cancelled.tasks.t1?.entries.length, 0);
});
