import assert from "node:assert/strict";
import test from "node:test";
import {
  evidenceDigest,
  extractEvidence,
  hasWriteEvidence,
  recipientValues,
  resultEchoesRecipients,
  verifiedWrite,
} from "../lib/rocko/v16/capabilities/evidence";
import { verifyAnswer } from "../lib/rocko/v16/claim-verifier";
import { createTaskState } from "../lib/rocko/v16/tasks/controller";
import type { TaskState } from "../lib/rocko/v16/tasks/types";

function task(overrides: Partial<TaskState> = {}): TaskState {
  const state = createTaskState({
    id: "task-1",
    index: 1,
    title: "Add Sam to the event",
    goal: "invite Sam",
    doneWhen: "Sam is on the event",
  });
  state.status = "done";
  state.startedAt = Date.now() - 1_000;
  state.durationMs = 1_000;
  return Object.assign(state, overrides);
}

function writeStep(evidence: TaskState["steps"][number]["evidence"]) {
  return {
    id: "step-1",
    taskId: "task-1",
    kind: "action" as const,
    display: { title: "Adding Sam", titleDone: "Added Sam" },
    status: "done" as const,
    evidence,
    risk: "write_external" as const,
    capabilityId: "add_attendee",
  };
}

test("extractEvidence pulls ids, links, success and recipients from nested results", () => {
  const evidence = extractEvidence({
    eventId: "evt_123",
    htmlLink: "https://calendar.example.com/event/evt_123",
    success: true,
    attendees: [{ email: "sam@example.com" }, { email: "maya@example.com" }],
    nested: { message_id: "msg_9", total_count: 2 },
  });
  const kinds = new Set(evidence.map((item) => item.kind));
  assert.ok(evidence.some((item) => item.kind === "id" && item.value === "evt_123"));
  assert.ok(evidence.some((item) => item.kind === "url"));
  assert.ok(kinds.has("success"));
  assert.ok(kinds.has("recipient"));
  assert.ok(evidence.some((item) => item.kind === "message" && item.value === "msg_9"));
  assert.ok(evidence.length <= 12);
});

test("recipient extraction and echo checks are generic", () => {
  const values = recipientValues({
    attendees: ["Sam@Example.com", { email: "maya@example.com" }],
    subject: "not an email",
  });
  assert.deepEqual(values.sort(), ["maya@example.com", "sam@example.com"]);
  assert.equal(
    resultEchoesRecipients({ attendees: ["sam@example.com"] }, ["sam@example.com"]),
    true,
  );
  assert.equal(
    resultEchoesRecipients({ attendees: ["maya@example.com"] }, ["sam@example.com"]),
    false,
  );
  assert.equal(resultEchoesRecipients({}, []), true);
});

test("writes need evidence and recipient echo, reads do not", () => {
  const read = verifiedWrite({
    risk: "read",
    evidence: [],
    result: {},
    args: {},
    ok: true,
  });
  assert.equal(read.ok, true);

  const missing = verifiedWrite({
    risk: "write_external",
    evidence: [],
    result: {},
    args: {},
    ok: true,
  });
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? "", /verifiable/i);

  const echoed = verifiedWrite({
    risk: "write_external",
    evidence: [{ kind: "id", label: "Event", value: "evt_1" }],
    result: { attendees: ["sam@example.com"] },
    args: { attendees: ["sam@example.com"] },
    ok: true,
  });
  assert.equal(echoed.ok, true);
  assert.ok(echoed.evidence.some((item) => item.kind === "recipient"));

  const silent = verifiedWrite({
    risk: "write_external",
    evidence: [{ kind: "id", label: "Event", value: "evt_1" }],
    result: { attendees: ["maya@example.com"] },
    args: { attendees: ["sam@example.com"] },
    ok: true,
  });
  assert.equal(silent.ok, true);
  assert.match(silent.warning ?? "", /recipients/i);
});

test("hasWriteEvidence accepts ids, links, success and recipients", () => {
  assert.equal(hasWriteEvidence([{ kind: "id", label: "Id", value: "1" }]), true);
  assert.equal(hasWriteEvidence([{ kind: "count", label: "Count", value: "2" }]), false);
  assert.equal(hasWriteEvidence([]), false);
  assert.equal(
    evidenceDigest([
      { kind: "id", label: "Event", value: "evt_1" },
      { kind: "recipient", label: "Recipient", value: "sam@example.com" },
    ]),
    "Event: evt_1 · Recipient: sam@example.com",
  );
});

test("claim verifier strips unsupported write claims", () => {
  const result = verifyAnswer({
    answer: "Done — I added Sam to the event. The event is on Thursday.",
    tasks: [],
  });
  assert.equal(result.removedClaim, true);
  assert.ok(!/I added Sam/i.test(result.answer));
  assert.match(result.answer, /couldn’t verify/i);
  assert.equal(result.verification, "unverified");
});

test("claim verifier keeps claims backed by verified writes", () => {
  const state = task({
    evidence: [
      { kind: "id", label: "Event", value: "evt_1" },
      { kind: "recipient", label: "Recipient", value: "sam@example.com" },
    ],
    steps: [
      writeStep([
        { kind: "id", label: "Event", value: "evt_1" },
        { kind: "recipient", label: "Recipient", value: "sam@example.com" },
      ]),
    ],
  });
  const result = verifyAnswer({
    answer: "Done — I added Sam to the event on Thursday.",
    tasks: [state],
  });
  assert.equal(result.removedClaim, false);
  assert.match(result.answer, /I added Sam/);
  assert.equal(result.verification, "verified");
});

test("failed tasks can never support success claims", () => {
  const failed = task({ status: "error", error: "Provider rejected the write" });
  const result = verifyAnswer({
    answer: "I updated the event.",
    tasks: [failed],
  });
  assert.equal(result.removedClaim, true);
  assert.notEqual(result.verification, "verified");
});

test("recipient claims require recipient evidence", () => {
  const state = task({
    evidence: [{ kind: "id", label: "Event", value: "evt_1" }],
    steps: [
      writeStep([{ kind: "id", label: "Event", value: "evt_1" }]),
    ],
  });
  const result = verifyAnswer({
    answer: "I invited Sam and shared the event with them.",
    tasks: [state],
  });
  assert.equal(result.removedClaim, true);
  assert.ok(!/invited Sam/i.test(result.answer));
});

test("unverified writes downgrade the answer to partial", () => {
  const state = task({
    evidence: [{ kind: "id", label: "Message", value: "msg_1" }],
    steps: [
      {
        ...writeStep([{ kind: "message", label: "Message", value: "msg_1" }]),
        warning: "The result did not confirm the recipients.",
      },
    ],
  });
  const result = verifyAnswer({
    answer: "I emailed Sam the update.",
    tasks: [state],
  });
  assert.equal(result.verification, "partial");
});
