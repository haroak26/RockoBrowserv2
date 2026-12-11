import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import {
  cancelTurnGates,
  gateCountForTests,
  resetGatesForTests,
  resolveAction,
  resolveInput,
  waitForAction,
  waitForInput,
} from "../lib/rocko/v16/gates";

beforeEach(() => {
  resetGatesForTests();
});

test("a confirmation gate resolves only for its owner", async () => {
  const gate = waitForAction({ owner: "user-1", turnId: "turn-1" });
  assert.equal(resolveAction(gate.id, "user-2", true), false);
  assert.equal(resolveAction(gate.id, "user-1", false), true);
  assert.deepEqual(await gate.promise, { type: "rejected" });
  assert.equal(gateCountForTests(), 0);
});

test("an approval resumes the same gate", async () => {
  const gate = waitForAction({ owner: "user-1", turnId: "turn-1" });
  assert.equal(resolveAction(gate.id, "user-1", true), true);
  assert.deepEqual(await gate.promise, { type: "approved" });
  assert.equal(resolveAction(gate.id, "user-1", true), false);
});

test("input gates carry submitted values", async () => {
  const gate = waitForInput({ owner: "user-1", turnId: "turn-2" });
  assert.equal(
    resolveInput(gate.id, "user-1", { title: "Planning", date: "2026-11-26" }),
    true,
  );
  assert.deepEqual(await gate.promise, {
    type: "input",
    values: { title: "Planning", date: "2026-11-26" },
  });
});

test("cancelling a turn resolves its gates and clears them", async () => {
  const first = waitForAction({ owner: "user-1", turnId: "turn-3" });
  const second = waitForInput({ owner: "user-1", turnId: "turn-3" });
  const other = waitForAction({ owner: "user-1", turnId: "turn-4" });
  cancelTurnGates("turn-3");
  assert.deepEqual(await first.promise, { type: "cancelled" });
  assert.deepEqual(await second.promise, { type: "cancelled" });
  assert.equal(gateCountForTests(), 1);
  assert.equal(resolveAction(other.id, "user-1", true), true);
  assert.deepEqual(await other.promise, { type: "approved" });
});
