import type {
  RockoV16Event,
  RockoV16EventBody,
  StoredV16Turn,
} from "@shared/rocko-v16/events";
import {
  applyV16Event,
  reduceV16Events,
  type TurnV16View,
} from "./turnMachine";

/** Keep one stored event log under 2 MB, trimming reasoning first. */
export const V16_STORED_EVENT_LIMIT = 2 * 1024 * 1024;

function eventBytes(events: RockoV16Event[]): number {
  try {
    return new TextEncoder().encode(JSON.stringify(events)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function isCritical(event: RockoV16Event): boolean {
  switch (event.type) {
    case "turn.started":
    case "phase":
    case "tasks.planned":
    case "task.added":
    case "task.started":
    case "task.completed":
    case "step.started":
    case "step.completed":
    case "commentary.completed":
    case "answer.started":
    case "answer.completed":
    case "connector.required":
    case "notice":
    case "turn.completed":
    case "error":
      return true;
    default:
      return false;
  }
}

/**
 * Compacts a v16 event log to fit the stored budget without breaking replay.
 *
 * Order of sacrifice:
 *   1. reasoning deltas (raw text is the largest and least critical)
 *   2. commentary deltas (the completed block carries the text)
 *   3. step/task progress updates (started/completed remain)
 *   4. oldest non-critical events
 */
export function compactV16Events(
  events: RockoV16Event[],
  limit: number = V16_STORED_EVENT_LIMIT,
): RockoV16Event[] {
  if (events.length === 0 || eventBytes(events) <= limit) return events.slice();

  let next = events.filter((event) => event.type !== "reasoning.delta");
  if (eventBytes(next) <= limit) return next;

  next = next.filter((event) => event.type !== "commentary.delta");
  if (eventBytes(next) <= limit) return next;

  next = next.filter(
    (event) =>
      event.type !== "step.updated" &&
      event.type !== "task.updated" &&
      event.type !== "reasoning.started" &&
      event.type !== "reasoning.completed",
  );
  if (eventBytes(next) <= limit) return next;

  const critical = next.filter(isCritical);
  if (eventBytes(critical) <= limit) {
    const criticalIds = new Set(critical.map((event) => event.seq));
    const kept: RockoV16Event[] = [];
    let budget = limit;
    for (const event of next) {
      if (criticalIds.has(event.seq)) {
        kept.push(event);
        continue;
      }
      const size = eventBytes([event]);
      if (size < budget) {
        kept.push(event);
        budget -= size;
      }
    }
    if (eventBytes(kept) <= limit) return kept;
    return critical;
  }

  // Even the critical events are too big. Keep the most recent ones, but
  // always preserve the start and the end of the turn so replay is coherent.
  const head = critical.filter(
    (event) =>
      event.type === "turn.started" ||
      event.type === "tasks.planned" ||
      event.type === "task.added",
  );
  const tail: RockoV16Event[] = [];
  const headIds = new Set(head.map((event) => event.seq));
  let budget = Math.max(0, limit - eventBytes(head));
  for (let index = critical.length - 1; index >= 0; index -= 1) {
    const event = critical[index];
    if (headIds.has(event.seq)) continue;
    const size = eventBytes([event]);
    if (size > budget) continue;
    tail.unshift(event);
    budget -= size;
  }
  return [...head, ...tail];
}


/**
 * Settle a turn whose stream ended without a `turn.completed` event (abort,
 * network drop, reload of a partial log). Running work becomes cancelled so
 * replay never shows a spinner forever.
 */
export function settleV16Turn(
  events: RockoV16Event[],
  view: TurnV16View,
  status: "cancelled" | "error" = "cancelled",
): { events: RockoV16Event[]; view: TurnV16View } {
  if (view.completed) return { events, view };
  let seq = events.reduce((max, event) => Math.max(max, event.seq), 0);
  let nextView = view;
  const next: RockoV16Event[] = [...events];
  const push = (body: RockoV16EventBody) => {
    seq += 1;
    const event = { ...body, seq } as RockoV16Event;
    next.push(event);
    nextView = applyV16Event(nextView, event);
  };
  for (const task of Object.values(view.tasks)) {
    if (
      task.status !== "running" &&
      task.status !== "pending" &&
      task.status !== "awaiting_confirmation" &&
      task.status !== "awaiting_input"
    ) {
      continue;
    }
    for (const step of task.steps) {
      if (
        step.status === "running" ||
        step.status === "awaiting_confirmation" ||
        step.status === "awaiting_input"
      ) {
        push({
          type: "step.completed",
          id: step.id,
          taskId: task.id,
          status: "cancelled",
          display: step.display,
        });
      }
    }
    push({
      type: "task.completed",
      id: task.id,
      status: task.status === "pending" ? "skipped" : "cancelled",
      durationMs: task.durationMs ?? 0,
    });
  }
  push({
    type: "notice",
    level: "warning",
    text: "The turn stopped before it finished. You can retry.",
    code: "turn.interrupted",
  });
  push({
    type: "turn.completed",
    status,
    durationMs: 0,
  });
  return { events: next, view: nextView };
}

export function storedV16Turn(
  view: TurnV16View,
  events: RockoV16Event[],
  fallbackAnswer: string,
): StoredV16Turn {
  const answer = view.answer.text.trim() || fallbackAnswer.trim();
  return {
    turnId: view.turnId,
    events: compactV16Events(events),
    answer,
    createdAt: Date.now(),
  };
}

export function replayV16Turn(turn: StoredV16Turn): TurnV16View {
  return reduceV16Events(turn.events);
}

/** Build a minimal stored turn for chats migrated from older pipelines. */
export function legacyStoredV16Turn(
  messageId: string,
  content: string,
  createdAt: number,
): StoredV16Turn {
  const turnId = `legacy_${messageId}`;
  const events: RockoV16Event[] = [
    {
      type: "turn.started",
      turnId,
      model: "legacy",
      lane: "direct",
      reasoningEffort: "none",
      startedAt: createdAt,
      seq: 1,
    },
    { type: "answer.started", seq: 2 },
    { type: "answer.delta", delta: content, seq: 3 },
    {
      type: "answer.completed",
      text: content,
      citations: [],
      verification: "unverified",
      seq: 4,
    },
    {
      type: "turn.completed",
      status: "done",
      durationMs: 0,
      seq: 5,
    },
  ];
  return { turnId, events, answer: content, createdAt };
}

