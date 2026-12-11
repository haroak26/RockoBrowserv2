import { sql } from "drizzle-orm";
import { db } from "../db";
import { runtimeSchemaGuardsEnabled } from "./schema-version";

/**
 * Durable background jobs. Work is claimed with `FOR UPDATE SKIP LOCKED` so
 * multiple API instances can share the queue, and a crashed worker's rows are
 * released by the stale-lock sweep rather than being lost.
 */

export type JobPayload = Record<string, unknown>;
export type JobHandler = (payload: JobPayload) => Promise<void>;

const handlers = new Map<string, JobHandler>();
const WORKER_ID = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
const POLL_INTERVAL_MS = 5_000;
const STALE_LOCK_MS = 5 * 60_000;

let workerTimer: ReturnType<typeof setInterval> | null = null;
let processing = false;

export function registerJobHandler(type: string, handler: JobHandler): void {
  handlers.set(type, handler);
}

/** Dev/test convenience; production gets the table from migration 0099. */
async function ensureJobSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "jobs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "type" text NOT NULL,
      "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "status" text NOT NULL DEFAULT 'pending',
      "run_at" timestamptz NOT NULL DEFAULT now(),
      "attempts" integer NOT NULL DEFAULT 0,
      "max_attempts" integer NOT NULL DEFAULT 5,
      "locked_at" timestamptz,
      "locked_by" text,
      "last_error" text,
      "completed_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    )
  `);
}

export async function enqueueJob(
  type: string,
  payload: JobPayload,
  options?: { runAt?: Date; maxAttempts?: number },
): Promise<string> {
  const result = await db.execute<{ id: string }>(sql`
    INSERT INTO "jobs" ("type", "payload", "run_at", "max_attempts")
    VALUES (
      ${type},
      ${JSON.stringify(payload)}::jsonb,
      ${options?.runAt ?? new Date()},
      ${options?.maxAttempts ?? 5}
    )
    RETURNING "id"
  `);
  return result.rows[0].id;
}

/** Releases jobs held by a worker that died before finishing. */
export async function recoverStaleJobs(): Promise<void> {
  await db.execute(sql`
    UPDATE "jobs"
    SET "status" = 'pending', "locked_at" = NULL, "locked_by" = NULL
    WHERE "status" = 'running'
      AND "locked_at" IS NOT NULL
      AND "locked_at" < now() - (${STALE_LOCK_MS}::int * interval '1 millisecond')
  `);
}

async function claimJobs(limit: number): Promise<Array<{ id: string; type: string; payload: JobPayload; attempts: number; max_attempts: number }>> {
  const result = await db.execute<{
    id: string;
    type: string;
    payload: JobPayload;
    attempts: number;
    max_attempts: number;
  }>(sql`
    UPDATE "jobs"
    SET "status" = 'running',
        "locked_at" = now(),
        "locked_by" = ${WORKER_ID},
        "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id" FROM "jobs"
      WHERE "status" = 'pending' AND "run_at" <= now()
      ORDER BY "run_at" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "type", "payload", "attempts", "max_attempts"
  `);
  return result.rows;
}

export async function processDueJobs(limit = 10): Promise<number> {
  if (processing) return 0;
  processing = true;
  try {
    const jobs = await claimJobs(limit);
    for (const job of jobs) {
      const handler = handlers.get(job.type);
      if (!handler) {
        await db.execute(sql`
          UPDATE "jobs"
          SET "status" = 'failed', "last_error" = ${`No handler for job type ${job.type}`}, "locked_at" = NULL
          WHERE "id" = ${job.id}
        `);
        console.error(`[jobs] no handler for type ${job.type} (${job.id})`);
        continue;
      }
      try {
        await handler(job.payload);
        await db.execute(sql`
          UPDATE "jobs"
          SET "status" = 'done', "completed_at" = now(), "locked_at" = NULL, "locked_by" = NULL, "last_error" = NULL
          WHERE "id" = ${job.id}
        `);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const retry = job.attempts < job.max_attempts;
        const delayMs = Math.min(60_000 * job.attempts, 15 * 60_000);
        if (retry) {
          await db.execute(sql`
            UPDATE "jobs"
            SET "status" = 'pending',
                "run_at" = ${new Date(Date.now() + delayMs)},
                "locked_at" = NULL,
                "locked_by" = NULL,
                "last_error" = ${message}
            WHERE "id" = ${job.id}
          `);
        } else {
          await db.execute(sql`
            UPDATE "jobs"
            SET "status" = 'failed', "locked_at" = NULL, "locked_by" = NULL, "last_error" = ${message}
            WHERE "id" = ${job.id}
          `);
        }
        console.error(
          `[jobs] ${job.type} ${job.id} failed (attempt ${job.attempts}/${job.max_attempts}): ${message}`,
        );
      }
    }
    return jobs.length;
  } finally {
    processing = false;
  }
}

export function startJobWorker(): void {
  if (workerTimer) return;
  void ensureJobSchema()
    .then(() => recoverStaleJobs())
    .then(() => processDueJobs())
    .catch((error) => console.error("[jobs] initial run failed:", error));
  workerTimer = setInterval(() => {
    void processDueJobs().catch((error) => console.error("[jobs] worker tick failed:", error));
  }, POLL_INTERVAL_MS);
  workerTimer.unref?.();
}

export function stopJobWorker(): void {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
}
