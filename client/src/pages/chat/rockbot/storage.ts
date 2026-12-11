import type {
  RockbotEvent,
  RockbotEventBody,
  StoredRockbotTurn,
} from "@shared/rockbot/events";
import {
  applyRockbotEvent,
  reduceRockbotEvents,
  type RockbotTurnView,
} from "./turnMachine";

export const ROCKBOT_STORED_EVENT_LIMIT = 2 * 1024 * 1024;

function bytes(events: RockbotEvent[]): number {
  try {
    return new TextEncoder().encode(JSON.stringify(events)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function critical(event: RockbotEvent): boolean {
  switch (event.type) {
    case "turn_start":
    case "plan":
    case "task_status":
    case "commentary":
    case "thinking":
    case "tool_call":
    case "tool_result":
    case "file":
    case "connector_required":
    case "handoff":
    case "computer_session":
    case "computer_step":
    case "error":
    case "final":
    case "turn_end":
      return true;
    default:
      return false;
  }
}

/**
 * Trims deltas first, then non-critical progress, then the oldest optional
 * events. The turn stays fully replayable.
 */
export function compactRockbotEvents(
  events: RockbotEvent[],
  limit = ROCKBOT_STORED_EVENT_LIMIT,
): RockbotEvent[] {
  if (events.length === 0 || bytes(events) <= limit) return events.slice();
  let next = events.filter(
    (event) =>
      event.type !== "thinking_delta" &&
      event.type !== "commentary_delta" &&
      event.type !== "tool_preview" &&
      event.type !== "tool_preview_end" &&
      event.type !== "computer_cursor" &&
      event.type !== "final_delta",
  );
  if (bytes(next) <= limit) return next;
  next = next.filter((event) => event.type !== "connector_required");
  if (bytes(next) <= limit) return next;
  const required = next.filter(critical);
  if (bytes(required) <= limit) {
    const ids = new Set(required.map((event) => event.seq));
    const kept: RockbotEvent[] = [];
    for (const event of next) {
      if (ids.has(event.seq)) kept.push(event);
    }
    if (bytes(kept) <= limit) return kept;
  }
  const head = required.filter(
    (event) => event.type === "turn_start" || event.type === "plan",
  );
  const tail: RockbotEvent[] = [];
  let budget = Math.max(0, limit - bytes(head));
  const headIds = new Set(head.map((event) => event.seq));
  for (let index = required.length - 1; index >= 0; index -= 1) {
    const event = required[index] as RockbotEvent;
    if (headIds.has(event.seq)) continue;
    const size = bytes([event]);
    if (size > budget) continue;
    tail.unshift(event);
    budget -= size;
  }
  return [...head, ...tail];
}

/** Close a partial stream so the UI never shows a spinner forever. */
export function settleRockbotTurn(
  events: RockbotEvent[],
  view: RockbotTurnView,
  status: "cancelled" | "error" = "cancelled",
): { events: RockbotEvent[]; view: RockbotTurnView } {
  if (view.completed && events.some((event) => event.type === "final")) {
    return { events, view };
  }
  let seq = events.reduce((max, event) => Math.max(max, event.seq), 0);
  const next: RockbotEvent[] = [...events];
  let nextView = view;
  const push = (body: RockbotEventBody) => {
    seq += 1;
    const event = {
      ...body,
      id: `settle_${seq}`,
      sessionId: events[0]?.sessionId ?? "client",
      turnId: view.turnId || "turn_unknown",
      taskId: null,
      seq,
      ts: Date.now(),
    } as RockbotEvent;
    next.push(event);
    nextView = applyRockbotEvent(nextView, event);
  };
  if (view.answer.text.trim() && !events.some((event) => event.type === "final")) {
    push({
      type: "final",
      data: { text: view.answer.text, verification: "unverified" },
    });
  }
  if (!view.completed) {
    push({
      type: "turn_end",
      data: {
        status,
        durationMs: 0,
      },
    });
  }
  return { events: next, view: nextView };
}

export function storedRockbotTurn(
  view: RockbotTurnView,
  events: RockbotEvent[],
  fallbackAnswer: string,
): StoredRockbotTurn {
  const answer = view.answer.text.trim() || fallbackAnswer.trim();
  let next = compactRockbotEvents(events);
  if (answer && !next.some((event) => event.type === "final")) {
    const seq = next.reduce((max, event) => Math.max(max, event.seq), 0) + 1;
    const final = {
      id: `final_${seq}`,
      sessionId: next[0]?.sessionId ?? "client",
      turnId: view.turnId || "turn_unknown",
      taskId: null,
      seq,
      ts: Date.now(),
      type: "final",
      data: { text: answer, verification: "unverified" },
    } as RockbotEvent;
    const end = next.findIndex((event) => event.type === "turn_end");
    next = [...next];
    if (end >= 0) next.splice(end, 0, final);
    else next.push(final);
    next = compactRockbotEvents(next);
  }
  return {
    turnId: view.turnId,
    events: next,
    answer,
    createdAt: Date.now(),
  };
}

export function replayRockbotTurn(turn: StoredRockbotTurn): RockbotTurnView {
  return reduceRockbotEvents(turn.events);
}

/** Minimal turn for assistant messages stored before the RockBot UI. */
export function legacyRockbotTurn(
  messageId: string,
  content: string,
  createdAt: number,
): StoredRockbotTurn {
  const turnId = `legacy_${messageId}`;
  const base = {
    id: `legacy_${messageId}`,
    sessionId: "legacy",
    turnId,
    taskId: null,
    ts: createdAt,
  };
  const events = [
    {
      ...base,
      seq: 1,
      type: "turn_start",
      data: { model: "legacy", startedAt: createdAt },
    },
    {
      ...base,
      seq: 2,
      type: "final",
      data: { text: content },
    },
    {
      ...base,
      seq: 3,
      type: "turn_end",
      data: { status: "done", durationMs: 0 },
    },
  ] as RockbotEvent[];
  return { turnId, events, answer: content, createdAt };
}
