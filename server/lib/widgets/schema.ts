import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime schema guard for widgets and their submissions.
 * `drizzle-kit push`/`migrate` also create these (migrations/0061), but every
 * statement is IF NOT EXISTS so drifted environments still work — the same
 * guard pattern communities and notifications use.
 */
let ensured: Promise<void> | undefined;

export function ensureWidgetSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "widgets" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "embed_key" text NOT NULL,
        "status" text DEFAULT 'disabled' NOT NULL,
        "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "open_count" integer DEFAULT 0 NOT NULL,
        "submission_count" integer DEFAULT 0 NOT NULL,
        "first_opened_at" timestamp,
        "last_opened_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    /* Widgets are opt-in since migration 0063 — keep the default in step. */
    await db.execute(sql`ALTER TABLE "widgets" ALTER COLUMN "status" SET DEFAULT 'disabled'`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "widgets_project_idx" ON "widgets" ("project_id")`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "widgets_embed_key_idx" ON "widgets" ("embed_key")`);

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "widget_submissions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "widget_id" uuid NOT NULL REFERENCES "widgets"("id") ON DELETE CASCADE,
        "stack" text DEFAULT '' NOT NULL,
        "message" text NOT NULL,
        "status" text DEFAULT 'new' NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    /* Tables created before migration 0062 lack the triage status. */
    await db.execute(sql`ALTER TABLE "widget_submissions" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'new' NOT NULL`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "widget_submissions_widget_idx" ON "widget_submissions" ("widget_id", "created_at" DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "widget_submissions_widget_status_idx" ON "widget_submissions" ("widget_id", "status")`);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
