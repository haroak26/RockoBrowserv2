import type { Evidence } from "@shared/rocko-v16/events";
import type { TaskState } from "./tasks/types";
import { hasWriteEvidence } from "./capabilities/evidence";

const CLAIM =
  /\b(?:I|we)\s+(?:have\s+|just\s+)?(?:created|sent|updated|deleted|scheduled|invited|uploaded|shared|added|removed|booked|cancelled|canceled|archived|posted|replied|emailed)\b/i;

const CLAIM_ANY =
  /\b(?:created|sent|updated|deleted|scheduled|invited|uploaded|shared|added|removed|booked|cancelled|canceled|archived|posted|replied|emailed)\b/i;

const RECIPIENT_CLAIM =
  /\b(?:invite[ds]?|guests?|attendees?|recipients?|rsvp)\b/i;
const SEND_CLAIM =
  /\b(?:email(?:ed)?|sent|messages?|repl(?:y|ied)|invitations?)\b/i;

function sentences(text: string): string[] {
  const parts = text.match(/[^.!?\n]+[.!?]?/g);
  return parts ? parts.map((part) => part.trim()).filter(Boolean) : [];
}

function evidenceFor(tasks: TaskState[]): Evidence[] {
  const seen = new Set<string>();
  const evidence: Evidence[] = [];
  for (const task of tasks) {
    if (task.status !== "done") continue;
    for (const item of task.evidence) {
      const key = `${item.kind}:${item.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      evidence.push(item);
    }
  }
  return evidence;
}

function hasFailure(tasks: TaskState[]): boolean {
  return tasks.some(
    (task) =>
      task.status === "error" ||
      task.status === "skipped" ||
      task.status === "cancelled",
  );
}

function writeResolved(task: TaskState, index: number): boolean {
  const step = task.steps[index];
  if (!step) return false;
  if (hasWriteEvidence(step.evidence)) return true;
  return task.steps.slice(index + 1).some(
    (later) =>
      later.status === "done" &&
      hasWriteEvidence(later.evidence) &&
      (later.risk === "read" ||
        later.kind === "read" ||
        later.kind === "search" ||
        later.kind === "file" ||
        later.kind === "image" ||
        later.kind === "code" ||
        later.kind === "skill"),
  );
}

function hasRecipientEvidence(evidence: Evidence[]): boolean {
  return evidence.some((item) => item.kind === "recipient");
}

function hasMessageEvidence(evidence: Evidence[]): boolean {
  return evidence.some(
    (item) =>
      item.kind === "message" ||
      item.kind === "thread" ||
      item.kind === "recipient" ||
      item.kind === "id" ||
      item.kind === "url" ||
      item.kind === "success",
  );
}

function sentenceSupported(sentence: string, evidence: Evidence[]): boolean {
  if (RECIPIENT_CLAIM.test(sentence)) return hasRecipientEvidence(evidence);
  if (SEND_CLAIM.test(sentence)) return hasMessageEvidence(evidence);
  if (CLAIM_ANY.test(sentence)) {
    return evidence.some((item) =>
      item.kind === "id" ||
      item.kind === "url" ||
      item.kind === "message" ||
      item.kind === "thread" ||
      item.kind === "success" ||
      item.kind === "recipient",
    );
  }
  return true;
}

export function verifyAnswer(input: {
  answer: string;
  tasks: TaskState[];
}): {
  answer: string;
  verification: "verified" | "partial" | "unverified";
  citations: { title: string; url: string }[];
  removedClaim: boolean;
} {
  const evidence = evidenceFor(input.tasks);
  const failed = hasFailure(input.tasks);
  const writes = input.tasks.flatMap((task) =>
    task.status === "done"
      ? task.steps
          .map((step, index) => ({ task, step, index }))
          .filter(
            ({ step }) =>
              step.risk === "write_external" || step.risk === "destructive",
          )
      : [],
  );
  const writesVerified = writes.every(({ task, index }) =>
    writeResolved(task, index),
  );
  const unverifiedWrites = input.tasks.some((task) =>
    task.steps.some((step) => Boolean(step.warning)),
  );
  const claims = writes.length > 0;

  let removedClaim = false;
  let answer = input.answer;
  if (CLAIM.test(answer)) {
    const kept = sentences(answer).filter((sentence) => {
      if (!CLAIM_ANY.test(sentence)) return true;
      if (sentenceSupported(sentence, evidence)) return true;
      removedClaim = true;
      return false;
    });
    if (removedClaim) {
      const next = kept.join(" ").trim();
      answer = next
        ? `${next}\n\nI couldn’t verify every action, so I’m not reporting it as fully done.`
        : "I couldn’t verify that the action completed, so I’m not reporting it as done.";
    }
  }

  const citations: { title: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const item of evidence) {
    if (item.kind !== "url") continue;
    if (seen.has(item.value)) continue;
    seen.add(item.value);
    citations.push({ title: item.label || item.value, url: item.value });
    if (citations.length >= 8) break;
  }

  const verification: "verified" | "partial" | "unverified" =
    failed
      ? "partial"
      : !claims && input.tasks.length > 0
        ? "verified"
      : claims && writesVerified && !failed && !unverifiedWrites
        ? "verified"
        : failed || (claims && writesVerified)
          ? "partial"
          : input.tasks.length > 0
            ? "verified"
            : "unverified";

  return { answer, verification, citations, removedClaim };
}
