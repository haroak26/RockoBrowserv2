import assert from "node:assert/strict";
import test from "node:test";
import { semanticWriteKey } from "../tools/executor";

test("create keys ignore attendee changes for the same event", () => {
  const base = {
    summary: "Film Pitch Meeting",
    start_time: "2026-11-24T10:00:00",
  };
  assert.equal(
    semanticWriteKey("googlecalendar__create_event", {
      ...base,
      attendees: ["guest@example.com"],
    }),
    semanticWriteKey("googlecalendar__create_event", {
      ...base,
      attendees: ["guest@example.com", "second@example.com"],
    }),
  );
});

test("create keys treat primary and formatted timestamps as equal", () => {
  assert.equal(
    semanticWriteKey("googlecalendar__create_event", {
      summary: "Film Pitch Meeting",
      start_time: "2026-11-24T10:00:00Z",
      calendar_id: "primary",
      attendees: ["guest@example.com"],
    }),
    semanticWriteKey("googlecalendar__create_event", {
      summary: "film pitch meeting",
      start_time: "2026-11-24T10:00:00+00:00",
      attendees: ["guest@example.com", "second@example.com"],
    }),
  );
});

test("update keys are scoped to the target id, not the payload", () => {
  assert.equal(
    semanticWriteKey("googlecalendar__patch_event", {
      event_id: "event_1",
      attendees: ["guest@example.com"],
    }),
    semanticWriteKey("googlecalendar__patch_event", {
      event_id: "event_1",
      summary: "Renamed",
    }),
  );
  assert.notEqual(
    semanticWriteKey("googlecalendar__patch_event", { event_id: "event_1" }),
    semanticWriteKey("googlecalendar__patch_event", { event_id: "event_2" }),
  );
});

test("send keys distinguish recipients and body", () => {
  const base = { subject: "Update", body: "The meeting moved." };
  assert.notEqual(
    semanticWriteKey("gmail__send_email", {
      ...base,
      to: "a@example.com",
    }),
    semanticWriteKey("gmail__send_email", {
      ...base,
      to: "b@example.com",
    }),
  );
  assert.notEqual(
    semanticWriteKey("gmail__send_email", {
      ...base,
      to: "a@example.com",
    }),
    semanticWriteKey("gmail__send_email", {
      ...base,
      body: "Different body.",
      to: "a@example.com",
    }),
  );
});
