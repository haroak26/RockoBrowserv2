import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, or } from "drizzle-orm";
import type { RockbotEvent } from "../../../../shared/rockbot/events";
import { ROCKBOT_DELTA_EVENTS } from "../../../../shared/rockbot/events";

export type RockbotRunStatus =
  | "running"
  | "awaiting_approval"
  | "awaiting_input"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "expired";

export interface RockbotRun {
  id: string;
  ownerKey: string;
  chatId: string;
  messageId: string;
  turnId: string | null;
  status: RockbotRunStatus;
  events: RockbotEvent[];
  error?: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  controller: AbortController;
  completion: Promise<void>;
  resolveCompletion: () => void;
  subscribers: Set<(event: RockbotEvent) => void>;
  persistTimer: ReturnType<typeof setTimeout> | null;
}

export interface RockbotRunSnapshot {
  id: string;
  ownerKey: string;
  chatId: string;
  messageId: string;
  turnId: string | null;
  status: RockbotRunStatus;
  events: RockbotEvent[];
  error?: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
}

const runs = new Map<string, RockbotRun>();
const MAX_ACTIVE_RUNS_PER_OWNER = 2;
const COMPLETED_RETENTION_MS = 30 * 60_000;

class RunLimitError extends Error {
  constructor() {
    super("RockBot is already working on two chats. Wait for one to finish.");
    this.name = "RunLimitError";
  }
}

function key(ownerKey: string, chatId: string): string {
  return `${ownerKey}::${chatId}`;
}

function isActive(status: RockbotRunStatus): boolean {
  return status === "running" || status === "awaiting_approval" || status === "awaiting_input";
}

function activeCount(ownerKey: string): number {
  let count = 0;
  for (const run of runs.values()) {
    if (run.ownerKey === ownerKey && isActive(run.status)) count += 1;
  }
  return count;
}

function pruneCompleted(): void {
  const cutoff = Date.now() - COMPLETED_RETENTION_MS;
  for (const [entry, run] of runs) {
    if (isActive(run.status)) continue;
    if ((run.completedAt ?? run.updatedAt) < cutoff) runs.delete(entry);
  }
}

function statusFromEvent(
  current: RockbotRunStatus,
  event: RockbotEvent,
): RockbotRunStatus {
  if (event.type === "permission_request") return "awaiting_approval";
  if (event.type === "permission_decision") return "running";
  if (event.type === "user_input_request") return "awaiting_input";
  if (event.type === "user_input_response") return "running";
  if (event.type === "turn_end") {
    if (event.data.status === "cancelled") return "cancelled";
    if (event.data.status === "error") return "failed";
    return "completed";
  }
  return current;
}

function journalEvents(run: RockbotRun): unknown[] {
  return run.events
    .filter((event) => !ROCKBOT_DELTA_EVENTS.has(event.type))
    .slice(-2_000) as unknown[];
}

async function persistRunNow(run: RockbotRun): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const { db } = await import("../../../db");
    const { rockbotRuns } = await import("@shared/schema");
    await db
      .insert(rockbotRuns)
      .values({
        id: run.id,
        ownerKey: run.ownerKey,
        chatId: run.chatId,
        messageId: run.messageId,
        turnId: run.turnId,
        status: run.status,
        events: journalEvents(run),
        error: run.error ?? null,
        startedAt: new Date(run.startedAt),
        updatedAt: new Date(run.updatedAt),
        completedAt: run.completedAt ? new Date(run.completedAt) : null,
      })
      .onConflictDoUpdate({
        target: rockbotRuns.id,
        set: {
          turnId: run.turnId,
          status: run.status,
          events: journalEvents(run),
          error: run.error ?? null,
          updatedAt: new Date(run.updatedAt),
          completedAt: run.completedAt ? new Date(run.completedAt) : null,
        },
      });
  } catch {
    // The journal is best-effort in environments without a database.
  }
}

function schedulePersist(run: RockbotRun, immediate = false): void {
  if (immediate) {
    if (run.persistTimer) clearTimeout(run.persistTimer);
    run.persistTimer = null;
    void persistRunNow(run);
    return;
  }
  if (run.persistTimer) return;
  run.persistTimer = setTimeout(() => {
    run.persistTimer = null;
    void persistRunNow(run);
  }, 200);
  run.persistTimer.unref?.();
}

export function createRockbotRun(input: {
  ownerKey: string;
  chatId: string;
  messageId: string;
}): RockbotRun {
  pruneCompleted();
  const existing = runs.get(key(input.ownerKey, input.chatId));
  if (existing && isActive(existing.status)) return existing;
  if (activeCount(input.ownerKey) >= MAX_ACTIVE_RUNS_PER_OWNER) {
    throw new RunLimitError();
  }
  let resolveCompletion!: () => void;
  const completion = new Promise<void>((resolve) => {
    resolveCompletion = resolve;
  });
  const now = Date.now();
  const run: RockbotRun = {
    id: `run_${randomUUID()}`,
    ownerKey: input.ownerKey,
    chatId: input.chatId,
    messageId: input.messageId,
    turnId: null,
    status: "running",
    events: [],
    startedAt: now,
    updatedAt: now,
    controller: new AbortController(),
    completion,
    resolveCompletion,
    subscribers: new Set(),
    persistTimer: null,
  };
  runs.set(key(run.ownerKey, run.chatId), run);
  schedulePersist(run, true);
  return run;
}

export function isRunLimitError(error: unknown): boolean {
  return error instanceof RunLimitError;
}

export function recordRunEvent(run: RockbotRun, event: RockbotEvent): void {
  run.events.push(event);
  run.turnId = event.turnId || run.turnId;
  run.status = statusFromEvent(run.status, event);
  run.updatedAt = Date.now();
  const critical =
    event.type === "turn_start" ||
    event.type === "permission_request" ||
    event.type === "permission_decision" ||
    event.type === "user_input_request" ||
    event.type === "user_input_response" ||
    event.type === "handoff" ||
    event.type === "turn_end";
  schedulePersist(run, critical);
  for (const subscriber of [...run.subscribers]) {
    try {
      subscriber(event);
    } catch {
      // A broken subscriber must never break the run.
    }
  }
  if (event.type === "turn_end") {
    if (run.persistTimer) clearTimeout(run.persistTimer);
    run.persistTimer = null;
    void persistRunNow(run);
    run.resolveCompletion();
  }
}

export function completeRockbotRun(
  run: RockbotRun,
  status: RockbotRunStatus,
  error?: string,
): void {
  if (!isActive(run.status) && run.status !== "running") {
    return;
  }
  run.status = status;
  run.error = error;
  run.completedAt = Date.now();
  run.updatedAt = run.completedAt;
  if (run.persistTimer) clearTimeout(run.persistTimer);
  run.persistTimer = null;
  void persistRunNow(run);
  run.resolveCompletion();
}

export function cancelRockbotRun(run: RockbotRun): void {
  if (!isActive(run.status)) return;
  run.controller.abort();
}

export function activeRockbotRun(
  ownerKey: string,
  chatId: string,
): RockbotRun | undefined {
  const run = runs.get(key(ownerKey, chatId));
  return run && isActive(run.status) ? run : undefined;
}

export function getRockbotRun(
  ownerKey: string,
  chatId: string,
): RockbotRun | undefined {
  return runs.get(key(ownerKey, chatId));
}

export function subscribeRockbotRun(
  run: RockbotRun,
  afterSeq: number,
  subscriber: (event: RockbotEvent) => void,
): () => void {
  for (const event of run.events) {
    if (event.seq > afterSeq) subscriber(event);
  }
  run.subscribers.add(subscriber);
  return () => {
    run.subscribers.delete(subscriber);
  };
}

export async function loadRockbotRun(
  ownerKey: string,
  chatId: string,
): Promise<RockbotRunSnapshot | null> {
  const live = getRockbotRun(ownerKey, chatId);
  if (live) return snapshot(live);
  if (!process.env.DATABASE_URL) return null;
  try {
    const { db } = await import("../../../db");
    const { rockbotRuns } = await import("@shared/schema");
    const rows = await db
      .select()
      .from(rockbotRuns)
      .where(and(eq(rockbotRuns.ownerKey, ownerKey), eq(rockbotRuns.chatId, chatId)))
      .orderBy(desc(rockbotRuns.updatedAt))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const stale = isActive(row.status as RockbotRunStatus);
    const status = stale ? "interrupted" : (row.status as RockbotRunStatus);
    if (stale) {
      await db
        .update(rockbotRuns)
        .set({ status: "interrupted", updatedAt: new Date() })
        .where(eq(rockbotRuns.id, row.id));
    }
    return {
      id: row.id,
      ownerKey: row.ownerKey,
      chatId: row.chatId,
      messageId: row.messageId,
      turnId: row.turnId,
      status,
      events: (row.events ?? []) as RockbotEvent[],
      ...(row.error ? { error: row.error } : {}),
      startedAt: row.startedAt.getTime(),
      updatedAt: row.updatedAt.getTime(),
      ...(row.completedAt ? { completedAt: row.completedAt.getTime() } : {}),
    };
  } catch {
    return null;
  }
}

export async function expireStaleRuns(): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const { db } = await import("../../../db");
    const { rockbotRuns } = await import("@shared/schema");
    await db
      .update(rockbotRuns)
      .set({ status: "interrupted", updatedAt: new Date() })
      .where(
        inArray(rockbotRuns.status, [
          "running",
          "awaiting_approval",
          "awaiting_input",
        ]),
      );
    const now = Date.now();
    await db
      .delete(rockbotRuns)
      .where(
        or(
          and(
            inArray(rockbotRuns.status, ["completed", "failed", "cancelled"]),
            lt(rockbotRuns.updatedAt, new Date(now - 7 * 24 * 60 * 60_000)),
          ),
          and(
            eq(rockbotRuns.status, "interrupted"),
            lt(rockbotRuns.updatedAt, new Date(now - 48 * 60 * 60_000)),
          ),
        ),
      );
  } catch {
    // Best-effort startup cleanup.
  }
}

export function snapshot(run: RockbotRun): RockbotRunSnapshot {
  return {
    id: run.id,
    ownerKey: run.ownerKey,
    chatId: run.chatId,
    messageId: run.messageId,
    turnId: run.turnId,
    status: run.status,
    events: run.events,
    ...(run.error ? { error: run.error } : {}),
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
  };
}

export function resetRockbotRunsForTests(): void {
  for (const run of runs.values()) {
    if (run.persistTimer) clearTimeout(run.persistTimer);
  }
  runs.clear();
}
