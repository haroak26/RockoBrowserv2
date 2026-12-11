import { sql } from "drizzle-orm";
import type { Options, Store } from "express-rate-limit";
import { db } from "../db";

/**
 * Postgres-backed rate-limit counters. Production uses this so limits are
 * shared across instances and survive a deploy; dev/test keep the default
 * in-memory store.
 */
export class PostgresRateLimitStore implements Store {
  localKeys = false;
  private windowMs = 60_000;
  readonly prefix: string;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
    if (!this.cleanupTimer) {
      this.cleanupTimer = setInterval(() => {
        void this.cleanup().catch((error) =>
          console.error("[rate-limit] cleanup failed:", error),
        );
      }, 5 * 60_000);
      this.cleanupTimer.unref?.();
    }
  }

  private namespaced(key: string): string {
    return `${this.prefix}:${key}`;
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date }> {
    const resetAt = new Date(Date.now() + this.windowMs);
    const result = await db.execute<{ total_hits: number; reset_at: Date }>(sql`
      INSERT INTO "rate_limit_hits" ("key", "total_hits", "reset_at", "updated_at")
      VALUES (${this.namespaced(key)}, 1, ${resetAt}, now())
      ON CONFLICT ("key") DO UPDATE SET
        "total_hits" = CASE
          WHEN "rate_limit_hits"."reset_at" <= now() THEN 1
          ELSE "rate_limit_hits"."total_hits" + 1
        END,
        "reset_at" = CASE
          WHEN "rate_limit_hits"."reset_at" <= now() THEN ${resetAt}
          ELSE "rate_limit_hits"."reset_at"
        END,
        "updated_at" = now()
      RETURNING "total_hits", "reset_at"
    `);
    const row = result.rows[0];
    return {
      totalHits: Number(row?.total_hits ?? 1),
      resetTime: row?.reset_at ? new Date(row.reset_at) : resetAt,
    };
  }

  async decrement(key: string): Promise<void> {
    await db.execute(sql`
      UPDATE "rate_limit_hits"
      SET "total_hits" = GREATEST("total_hits" - 1, 0)
      WHERE "key" = ${this.namespaced(key)}
    `);
  }

  async resetKey(key: string): Promise<void> {
    await db.execute(sql`DELETE FROM "rate_limit_hits" WHERE "key" = ${this.namespaced(key)}`);
  }

  async resetAll(): Promise<void> {
    await db.execute(sql`
      DELETE FROM "rate_limit_hits" WHERE "key" LIKE ${`${this.prefix}:%`}
    `);
  }

  private async cleanup(): Promise<void> {
    await db.execute(sql`
      DELETE FROM "rate_limit_hits" WHERE "reset_at" < now() - interval '1 hour'
    `);
  }
}

/** Shared store in production, memory store everywhere else. */
export function sharedRateLimitStore(prefix: string): PostgresRateLimitStore | undefined {
  if (process.env.NODE_ENV !== "production") return undefined;
  if (process.env.RATE_LIMIT_STORE === "memory") return undefined;
  return new PostgresRateLimitStore(prefix);
}
