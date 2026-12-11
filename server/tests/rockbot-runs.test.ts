import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { RockbotEvent } from "../../shared/rockbot/events";
import {
  activeRockbotRun,
  cancelRockbotRun,
  completeRockbotRun,
  createRockbotRun,
  getRockbotRun,
  isRunLimitError,
  recordRunEvent,
  resetRockbotRunsForTests,
  subscribeRockbotRun,
} from "../lib/rocko/rockbot/runs";

let seq = 0;

function event(type: RockbotEvent["type"], data: unknown): RockbotEvent {
  seq += 1;
  return {
    type,
    data,
    id: `e${seq}`,
    sessionId: "s",
    turnId: "turn_1",
    taskId: null,
    seq,
    ts: Date.now(),
  } as RockbotEvent;
}

beforeEach(() => {
  seq = 0;
  resetRockbotRunsForTests();
});

test("a run journals events and replays them after a sequence", () => {
  const run = createRockbotRun({ ownerKey: "u1", chatId: "c1", messageId: "m1" });
  recordRunEvent(run, event("turn_start", { model: "m", startedAt: 1 }));
  recordRunEvent(run, event("commentary", { text: "Working", kind: "opening" }));
  recordRunEvent(run, event("permission_request", {
    id: "p1",
    callId: "c1",
    tool: "gmail__send_email",
    reason: "Send",
    risk: "external",
    args: {},
  }));
  assert.equal(run.status, "awaiting_approval");
  const replayed: number[] = [];
  const unsubscribe = subscribeRockbotRun(run, 1, (entry) => replayed.push(entry.seq));
  assert.deepEqual(replayed, [2, 3]);
  unsubscribe();
  completeRockbotRun(run, "completed");
  assert.equal(getRockbotRun("u1", "c1")?.status, "completed");
  assert.equal(activeRockbotRun("u1", "c1"), undefined);
});

test("one chat reuses its active run and a user is capped at two", () => {
  const first = createRockbotRun({ ownerKey: "u2", chatId: "a", messageId: "m1" });
  const again = createRockbotRun({ ownerKey: "u2", chatId: "a", messageId: "m2" });
  assert.equal(first, again);
  createRockbotRun({ ownerKey: "u2", chatId: "b", messageId: "m3" });
  assert.throws(
    () => createRockbotRun({ ownerKey: "u2", chatId: "c", messageId: "m4" }),
    (error: unknown) => isRunLimitError(error),
  );
});

test("cancelling a run aborts its controller", () => {
  const run = createRockbotRun({ ownerKey: "u3", chatId: "c3", messageId: "m3" });
  assert.equal(run.controller.signal.aborted, false);
  cancelRockbotRun(run);
  assert.equal(run.controller.signal.aborted, true);
});
