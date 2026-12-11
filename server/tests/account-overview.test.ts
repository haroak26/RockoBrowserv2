import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeCalendarEvent,
  normalizeGmailMessage,
  normalizeImportanceScore,
  parseDashboardJson,
} from "../lib/rocko/dashboard/service";

test("dashboard JSON parses prefixed provider notices", () => {
  const parsed = parseDashboardJson(
    'PROVIDER REMOTE FILE: /mnt/files/mex/gulf.json\n\n{"successful":true,"data":{"messages":[{"messageId":"m1"}]}}',
  );
  assert.deepEqual(parsed, {
    successful: true,
    data: { messages: [{ messageId: "m1" }] },
  });
});

test("importance accepts both 0-10 and 0-100 scales", () => {
  assert.equal(normalizeImportanceScore(9), 90);
  assert.equal(normalizeImportanceScore(85), 85);
  assert.equal(normalizeImportanceScore(0), 0);
  assert.equal(normalizeImportanceScore("7"), 70);
  assert.equal(normalizeImportanceScore(null), 50);
});

test("Gmail messages keep metadata and a preview, never the full body", () => {
  const email = normalizeGmailMessage({
    messageId: "msg-1",
    threadId: "thread-1",
    sender: "Sarah Chen <sarah@example.com>",
    subject: "Contract signature needed today",
    preview: { body: "Can you review and sign before 5pm?" },
    messageText: "FULL BODY THAT MUST NOT BE STORED",
    messageTimestamp: "2026-11-24T10:00:00Z",
    display_url: "https://mail.google.com/mail/u/0/#inbox/msg-1",
  });
  assert.equal(email?.gmailMessageId, "msg-1");
  assert.equal(email?.fromName, "Sarah Chen");
  assert.equal(email?.fromEmail, "sarah@example.com");
  assert.equal(email?.subject, "Contract signature needed today");
  assert.equal(email?.snippet, "Can you review and sign before 5pm?");
  assert.equal(email?.receivedAt, "2026-11-24T10:00:00.000Z");
  assert.equal(email?.url, "https://mail.google.com/mail/u/0/#inbox/msg-1");
  assert.equal("messageText" in (email ?? {}), false);
});

test("calendar events keep time, attendees and the join link", () => {
  const event = normalizeCalendarEvent({
    id: "event-1",
    summary: "Rocko Engineering catch-up",
    start: { dateTime: "2026-11-25T10:00:00Z" },
    end: { dateTime: "2026-11-25T10:30:00Z" },
    attendees: [{ email: "sarah@example.com" }, { displayName: "Harry" }],
    hangoutLink: "https://meet.google.com/abc-defg-hij",
    htmlLink: "https://calendar.google.com/event?eid=1",
  });
  assert.equal(event?.title, "Rocko Engineering catch-up");
  assert.equal(event?.allDay, false);
  assert.equal(event?.start, "2026-11-25T10:00:00.000Z");
  assert.equal(event?.attendees.length, 2);
  assert.equal(event?.attendees[0]?.email, "sarah@example.com");
  assert.equal(event?.attendees[1]?.name, "Harry");
  assert.equal(event?.meetUrl, "https://meet.google.com/abc-defg-hij");
});
