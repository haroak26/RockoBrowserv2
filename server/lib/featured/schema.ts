import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime guard for the Rocko Featured tables. Mirrors the other
 * schema guards so environments that have not run the latest migration still
 * serve the page instead of erroring.
 */
let ensured: Promise<void> | undefined;

export function ensureFeaturedSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "featured_settings" (
        "project_id" uuid PRIMARY KEY REFERENCES "projects"("id") ON DELETE CASCADE,
        "enabled" boolean NOT NULL DEFAULT false,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      )
    `);

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "featured_launches" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "waitlist_id" uuid NOT NULL REFERENCES "waitlists"("id") ON DELETE CASCADE,
        "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "title" text NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "users_needed" integer NOT NULL DEFAULT 100,
        "image_urls" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(
      sql`ALTER TABLE "featured_launches" ADD COLUMN IF NOT EXISTS "image_urls" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "featured_launches_waitlist_idx" ON "featured_launches" ("waitlist_id")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "featured_launches_project_idx" ON "featured_launches" ("project_id", "created_at" DESC)`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "featured_launches_created_idx" ON "featured_launches" ("created_at" DESC)`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "featured_launch_votes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "launch_id" uuid NOT NULL REFERENCES "featured_launches"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "created_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "featured_launch_votes_launch_user_idx" ON "featured_launch_votes" ("launch_id", "user_id")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "featured_launch_votes_launch_idx" ON "featured_launch_votes" ("launch_id")`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "featured_launch_comments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "launch_id" uuid NOT NULL REFERENCES "featured_launches"("id") ON DELETE CASCADE,
        "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "author_name" text NOT NULL,
        "author_avatar_url" text,
        "body" text NOT NULL,
        "created_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "featured_launch_comments_launch_idx" ON "featured_launch_comments" ("launch_id", "created_at")`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
