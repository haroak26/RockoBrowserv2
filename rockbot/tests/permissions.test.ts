import assert from "node:assert/strict";
import test from "node:test";
import { toolDefaultRisk } from "../permissions/rules";

function risk(tool: string, args: Record<string, unknown>, metadata = {}) {
  return toolDefaultRisk(tool, "external", args, "high", metadata).action;
}

test("safe calendar creates are autonomous", () => {
  assert.equal(
    risk("googlecalendar__create_event", {
      summary: "Planning",
      start_time: "2026-11-25T10:00:00Z",
    }),
    "allow",
  );
  assert.equal(
    risk("gmail__create_draft", {
      to: "sam@example.com",
      subject: "Draft",
      body: "Hi",
    }),
    "allow",
  );
});

test("calendar invites, sends, updates and deletes ask", () => {
  assert.equal(
    risk("googlecalendar__create_event", {
      summary: "Planning",
      attendees: ["sam@example.com"],
    }),
    "ask",
  );
  assert.equal(risk("gmail__send_email", { to: "sam@example.com" }), "ask");
  assert.equal(
    risk("googlecalendar__patch_event", { event_id: "e1", summary: "Moved" }),
    "ask",
  );
  assert.equal(risk("googlecalendar__delete_event", { event_id: "e1" }), "ask");
  assert.equal(risk("stripe__create_charge", { amount: 100 }), "ask");
});

test("destructive metadata always asks", () => {
  assert.equal(
    risk("custom__update_record", { id: "1" }, { destructive: true }),
    "ask",
  );
});
