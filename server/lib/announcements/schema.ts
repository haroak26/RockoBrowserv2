import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime schema guard for project announcements. Mirrors the
 * waitlist/community guards so environments that have not run migrations
 * 0047–0049 still work after a deploy.
 */
let ensured: Promise<void> | undefined;

export function ensureAnnouncementSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "announcements" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "title" text NOT NULL,
        "body" text,
        "status" text DEFAULT 'draft' NOT NULL,
        "email_members" boolean DEFAULT true NOT NULL,
        "email_sent_at" timestamp,
        "created_by" uuid,
        "published_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "announcements_project_idx" ON "announcements" ("project_id", "created_at" DESC)`);
    // 0048: banners can target the community page, the waitlist page, or both.
    await db.execute(sql`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "surfaces" jsonb NOT NULL DEFAULT '["community"]'::jsonb`);
    // 0049: one-line banners with an optional link and custom colours.
    await db.execute(sql`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "link_label" text`);
    await db.execute(sql`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "link_url" text`);
    await db.execute(sql`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "title_color" text`);
    await db.execute(sql`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "link_color" text`);
    await db.execute(sql`ALTER TABLE "announcements" ALTER COLUMN "body" DROP NOT NULL`);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
