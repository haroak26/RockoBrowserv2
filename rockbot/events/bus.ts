import { randomUUID } from "node:crypto";
import type {
  CommentaryKind,
  RockbotEvent,
  RockbotEventBody,
} from "../../shared/rockbot/events";
import { ROCKBOT_DELTA_EVENTS } from "../../shared/rockbot/events";
import type { EventStore } from "./store";

export type EventSubscriber = (event: RockbotEvent) => void | Promise<void>;

export interface EmitOptions {
  turnId: string;
  taskId?: string | null;
}

export interface CommentaryExtra {
  fromTask?: string;
  toTask?: string;
  taskId?: string;
}

function eventId(): string {
  return `evt_${randomUUID()}`;
}

/**
 * In-process pub/sub. Persists first, then fans out. Streaming deltas are
 * broadcast only; they are never written to the append-only log.
 */
export class EventBus {
  private readonly subscribers = new Set<EventSubscriber>();
  private seq: number;

  constructor(
    readonly sessionId: string,
    private readonly store: EventStore,
  ) {
    this.seq = store.nextSeq(sessionId);
  }

  subscribe(subscriber: EventSubscriber): () => void {
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  async publish(
    body: RockbotEventBody,
    options: EmitOptions,
  ): Promise<RockbotEvent> {
    const event = {
      ...body,
      id: eventId(),
      sessionId: this.sessionId,
      turnId: options.turnId,
      taskId: options.taskId ?? null,
      seq: this.seq,
      ts: Date.now(),
    } as RockbotEvent;
    this.seq += 1;
    if (!ROCKBOT_DELTA_EVENTS.has(event.type)) {
      await this.store.append(event);
    }
    for (const subscriber of [...this.subscribers]) {
      try {
        await subscriber(event);
      } catch {
        // A broken subscriber must never break the agent loop.
      }
    }
    return event;
  }

  /** Subscribe and return the replay of what the session already did. */
  async attach(subscriber: EventSubscriber): Promise<RockbotEvent[]> {
    const replay = await this.store.replay(this.sessionId);
    this.subscribe(subscriber);
    return replay;
  }

  get lastSeq(): number {
    return this.seq - 1;
  }
}

/** A turn-scoped emitter so loops never have to repeat the turn id. */
export class TurnEmitter {
  constructor(
    readonly bus: EventBus,
    readonly turnId: string,
  ) {}

  emit(body: RockbotEventBody, taskId?: string | null): Promise<RockbotEvent> {
    return this.bus.publish(body, {
      turnId: this.turnId,
      taskId: taskId ?? null,
    });
  }

  commentary(
    text: string,
    kind: CommentaryKind,
    extra: CommentaryExtra = {},
  ): Promise<RockbotEvent> {
    return this.emit(
      {
        type: "commentary",
        data: {
          text,
          kind,
          ...(extra.fromTask ? { from_task: extra.fromTask } : {}),
          ...(extra.toTask ? { to_task: extra.toTask } : {}),
        },
      },
      extra.taskId ?? null,
    );
  }

  /**
   * Open a commentary entry that can be fed by a real model stream. The
   * start event is emitted immediately; every delta is ephemeral; end()
   * writes the replayable event with the full text.
   */
  async beginCommentary(
    kind: CommentaryKind,
    extra: CommentaryExtra = {},
  ): Promise<LiveCommentary> {
    const streamId = `c_${randomUUID()}`;
    const taskId = extra.taskId ?? null;
    const base = {
      kind,
      streamId,
      ...(extra.fromTask ? { from_task: extra.fromTask } : {}),
      ...(extra.toTask ? { to_task: extra.toTask } : {}),
    } as const;
    await this.emit(
      {
        type: "commentary",
        data: { ...base, text: "", streaming: true },
      },
      taskId,
    );
    let text = "";
    return {
      streamId,
      kind,
      delta: async (delta: string) => {
        if (!delta) return;
        text += delta;
        await this.emit(
          { type: "commentary_delta", data: { ...base, delta } },
          taskId,
        );
      },
      end: async (finalText?: string) => {
        const clean = (finalText ?? text).replace(/\s+/g, " ").trim();
        await this.emit(
          {
            type: "commentary",
            data: { ...base, text: clean, streaming: false },
          },
          taskId,
        );
      },
    };
  }

  /**
   * Stream a short commentary line so the user sees the sentence arrive
   * before the next task card appears. Deltas are ephemeral; the final event
   * carries the full text for replay.
   */
  async commentaryStream(
    text: string,
    kind: CommentaryKind,
    extra: CommentaryExtra = {},
    options: { paceMs?: number; chunkWords?: number } = {},
  ): Promise<void> {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const stream = await this.beginCommentary(kind, extra);
    const words = clean.split(" ");
    const size = Math.max(1, options.chunkWords ?? 3);
    const paceMs = Math.max(0, options.paceMs ?? 10);
    for (let index = 0; index < words.length; index += size) {
      const delta = `${words.slice(index, index + size).join(" ")}${
        index + size < words.length ? " " : ""
      }`;
      await stream.delta(delta);
      if (paceMs > 0 && index + size < words.length) {
        await new Promise((resolve) => setTimeout(resolve, paceMs));
      }
    }
    await stream.end(clean);
  }
}

export interface LiveCommentary {
  readonly streamId: string;
  readonly kind: CommentaryKind;
  delta(delta: string): Promise<void>;
  end(finalText?: string): Promise<void>;
}
