import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";
import { ensureWaitlistSchema } from "../waitlist/schema";

let ensured: Promise<void> | undefined;

export function ensureBroadcastSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await ensureWaitlistSchema();
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "broadcasts" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "subject" text DEFAULT '' NOT NULL,
        "preheader" text DEFAULT '' NOT NULL,
        "headline" text DEFAULT '' NOT NULL,
        "body_html" text DEFAULT '' NOT NULL,
        "cta_label" text DEFAULT '' NOT NULL,
        "cta_url" text DEFAULT '' NOT NULL,
        "audience" jsonb DEFAULT '{"kind":"all"}'::jsonb NOT NULL,
        "status" text DEFAULT 'draft' NOT NULL,
        "scheduled_for" timestamp,
        "sent_at" timestamp,
        "recipient_count" integer DEFAULT 0 NOT NULL,
        "open_count" integer DEFAULT 0 NOT NULL,
        "click_count" integer DEFAULT 0 NOT NULL,
        "last_error" text,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "broadcasts_project_idx" ON "broadcasts" ("project_id", "updated_at" DESC)`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "broadcasts_due_idx" ON "broadcasts" ("status", "scheduled_for")`,
    );
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "broadcast_id" uuid NOT NULL REFERENCES "broadcasts"("id") ON DELETE CASCADE,
        "member_id" uuid NOT NULL REFERENCES "members"("id") ON DELETE CASCADE,
        "email" text NOT NULL,
        "name" text,
        "status" text DEFAULT 'pending' NOT NULL,
        "error" text,
        "tracking_token" text,
        "opened_at" timestamp,
        "clicked_at" timestamp,
        "sent_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(
      sql`ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "tracking_token" text`,
    );
    await db.execute(
      sql`ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "opened_at" timestamp`,
    );
    await db.execute(
      sql`ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "clicked_at" timestamp`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_member_idx" ON "broadcast_recipients" ("broadcast_id", "member_id")`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_tracking_idx" ON "broadcast_recipients" ("tracking_token")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_idx" ON "broadcast_recipients" ("broadcast_id", "created_at" DESC)`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "data_repairs" (
        "key" text PRIMARY KEY,
        "applied_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    const repaired = await db.execute(
      sql`SELECT 1 FROM "data_repairs" WHERE "key" = 'broadcast-prefetch-opens-v1' LIMIT 1`,
    );
    if (repaired.rows.length === 0) {
      await db.execute(sql`
        UPDATE "broadcast_recipients"
        SET "opened_at" = NULL
        WHERE "opened_at" IS NOT NULL
          AND "sent_at" IS NOT NULL
          AND "opened_at" < "sent_at" + interval '60 seconds'
      `);
      await db.execute(sql`
        UPDATE "broadcasts" b
        SET "open_count" = COALESCE(counts.count, 0)
        FROM (
          SELECT b2."id", count(r."id") FILTER (WHERE r."opened_at" IS NOT NULL)::int AS count
          FROM "broadcasts" b2
          LEFT JOIN "broadcast_recipients" r ON r."broadcast_id" = b2."id"
          GROUP BY b2."id"
        ) counts
        WHERE b."id" = counts."id"
      `);
      await db.execute(
        sql`INSERT INTO "data_repairs" ("key") VALUES ('broadcast-prefetch-opens-v1') ON CONFLICT DO NOTHING`,
      );
    }
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
