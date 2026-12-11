import { randomUUID } from "node:crypto";
import type { RockbotEvent, RockbotHistoryMessage } from "../../shared/rockbot/events";
import { EventBus, type EventSubscriber } from "../events/bus";
import { MemoryEventStore, type EventStore, type StoredMessage } from "../events/store";

export interface TurnSummary {
  turnId: string;
  userAsk: string;
  did: string;
  files: string[];
  openIssues: string[];
  createdAt: number;
}

/**
 * Long-lived session: owns a workspace reference, the event log, messages and
 * turn summaries. Many turns share one sandbox and one history.
 */
export class Session {
  readonly id: string;
  readonly store: EventStore;
  readonly bus: EventBus;
  readonly history: RockbotHistoryMessage[] = [];
  readonly summaries: TurnSummary[] = [];
  readonly workspace: string;
  sandboxId: string | null;

  constructor(input: {
    id?: string;
    workspace: string;
    store?: EventStore;
    sandboxId?: string | null;
  }) {
    this.id = input.id ?? `session_${randomUUID()}`;
    this.workspace = input.workspace;
    this.sandboxId = input.sandboxId ?? null;
    this.store = input.store ?? new MemoryEventStore();
    this.bus = new EventBus(this.id, this.store);
  }

  onEvent(subscriber: EventSubscriber): () => void {
    return this.bus.subscribe(subscriber);
  }

  async replay(): Promise<RockbotEvent[]> {
    return this.store.replay(this.id);
  }

  async messages(): Promise<StoredMessage[]> {
    return this.store.messages(this.id);
  }

  addUserMessage(message: RockbotHistoryMessage): void {
    this.history.push(message);
  }

  addAssistantMessage(message: RockbotHistoryMessage): void {
    this.history.push(message);
  }

  addSummary(summary: TurnSummary): void {
    this.summaries.push(summary);
  }

  summaryLines(limit = 6): string[] {
    return this.summaries
      .slice(-limit)
      .map(
        (summary) =>
          `- Asked: ${summary.userAsk}\n  Did: ${summary.did}${
            summary.files.length > 0 ? `\n  Files: ${summary.files.join(", ")}` : ""
          }${summary.openIssues.length > 0 ? `\n  Open: ${summary.openIssues.join("; ")}` : ""}`,
      );
  }
}
