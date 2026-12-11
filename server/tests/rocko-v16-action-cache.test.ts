import assert from "node:assert/strict";
import test from "node:test";
import {
  actionKey,
  TurnActionCache,
} from "../lib/rocko/v16/capabilities/action-cache";
import type { CapabilityExecution } from "../lib/rocko/v16/capabilities/types";

function execution(label: string): CapabilityExecution {
  return {
    ok: true,
    summary: label,
    content: label,
    evidence: [{ kind: "id", label: "Id", value: label }],
  };
}

test("action keys are stable across object key order", () => {
  assert.equal(
    actionKey("gmail_send_email", { to: "sam@example.com", subject: "Hi" }),
    actionKey("gmail_send_email", { subject: "Hi", to: "sam@example.com" }),
  );
  assert.notEqual(
    actionKey("gmail_send_email", { to: "sam@example.com" }),
    actionKey("gmail_send_email", { to: "maya@example.com" }),
  );
});

test("an identical write is blocked until a read happens", () => {
  const cache = new TurnActionCache();
  const key = actionKey("gmail_send_email", { to: "sam@example.com" });
  assert.equal(cache.writeBlocker(key), null);
  cache.recordWrite(key, execution("sent"));
  const blocked = cache.writeBlocker(key);
  assert.ok(blocked);
  assert.equal(blocked?.summary, "sent");

  cache.recordRead(actionKey("gmail_list_emails", { q: "sam" }), execution("read"));
  assert.equal(cache.writeBlocker(key), null);
});

test("a write clears cached reads so verification reads are fresh", () => {
  const cache = new TurnActionCache();
  const readKey = actionKey("gmail_list_emails", { q: "sam" });
  cache.recordRead(readKey, execution("first"));
  assert.equal(cache.cachedRead(readKey)?.summary, "first");

  cache.recordWrite(
    actionKey("gmail_send_email", { to: "sam@example.com" }),
    execution("sent"),
  );
  assert.equal(cache.cachedRead(readKey), null);
});

test("identical reads are reused", () => {
  const cache = new TurnActionCache();
  const key = actionKey("google_calendar_list_events", { day: "2026-11-24" });
  assert.equal(cache.cachedRead(key), null);
  cache.recordRead(key, execution("events"));
  assert.equal(cache.cachedRead(key)?.summary, "events");
});
