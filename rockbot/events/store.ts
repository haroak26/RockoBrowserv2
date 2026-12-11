import type { RockbotEvent } from "../../shared/rockbot/events";
import { ROCKBOT_DELTA_EVENTS } from "../../shared/rockbot/events";

export interface StoredMessage {
  id: string;
  sessionId: string;
  turnId: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  toolCalls?: unknown;
  createdAt: number;
}

/**
 * Append-only event store. The SQLite implementation used in production
 * implements the same contract; this in-memory version keeps the harness
 * deterministic in tests and in the single-process web runtime.
 */
export interface EventStore {
  append(event: RockbotEvent): Promise<void>;
  replay(sessionId: string): Promise<RockbotEvent[]>;
  nextSeq(sessionId: string): number;
  appendMessage(message: StoredMessage): Promise<void>;
  messages(sessionId: string): Promise<StoredMessage[]>;
  lastSeq(sessionId: string): number;
}

export class MemoryEventStore implements EventStore {
  private readonly events = new Map<string, RockbotEvent[]>();
  private readonly messageLog = new Map<string, StoredMessage[]>();

  async append(event: RockbotEvent): Promise<void> {
    if (ROCKBOT_DELTA_EVENTS.has(event.type)) return;
    const list = this.events.get(event.sessionId) ?? [];
    list.push(event);
    this.events.set(event.sessionId, list);
  }

  async replay(sessionId: string): Promise<RockbotEvent[]> {
    return [...(this.events.get(sessionId) ?? [])];
  }

  nextSeq(sessionId: string): number {
    const list = this.events.get(sessionId) ?? [];
    return (list[list.length - 1]?.seq ?? 0) + 1;
  }

  lastSeq(sessionId: string): number {
    return this.nextSeq(sessionId) - 1;
  }

  async appendMessage(message: StoredMessage): Promise<void> {
    const list = this.messageLog.get(message.sessionId) ?? [];
    list.push(message);
    this.messageLog.set(message.sessionId, list);
  }

  async messages(sessionId: string): Promise<StoredMessage[]> {
    return [...(this.messageLog.get(sessionId) ?? [])];
  }

  clear(): void {
    this.events.clear();
    this.messageLog.clear();
  }
}

export const defaultEventStore = new MemoryEventStore();
