import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent guard for the silent audience-intelligence columns.
 *
 * `drizzle-kit migrate` applies migrations/0077 on managed databases, while
 * `db:push` environments get the columns from shared/schema.ts. This guard
 * keeps drifted databases working too, because the waitlist signup and the
 * Audience settings page both read these columns.
 */
let ensured: Promise<void> | undefined;

export function ensureAudienceSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      ALTER TABLE "projects"
      ADD COLUMN IF NOT EXISTS "audience_settings" jsonb NOT NULL
      DEFAULT '{"checkDeliverability":true,"blockDisposable":true,"flagRisky":true,"enrichProfiles":true,"overwriteEnrichment":false}'::jsonb
    `);

    await db.execute(
      sql`ALTER TABLE IF EXISTS "members" ADD COLUMN IF NOT EXISTS "email_health" text NOT NULL DEFAULT 'unknown'`,
    );
    await db.execute(
      sql`ALTER TABLE IF EXISTS "members" ADD COLUMN IF NOT EXISTS "email_health_reason" text`,
    );
    await db.execute(
      sql`ALTER TABLE IF EXISTS "members" ADD COLUMN IF NOT EXISTS "email_health_score" integer`,
    );
    await db.execute(
      sql`ALTER TABLE IF EXISTS "members" ADD COLUMN IF NOT EXISTS "email_health_checked_at" timestamp`,
    );
    await db.execute(
      sql`ALTER TABLE IF EXISTS "members" ADD COLUMN IF NOT EXISTS "email_enrichment" jsonb`,
    );
    await db.execute(
      sql`ALTER TABLE IF EXISTS "members" ADD COLUMN IF NOT EXISTS "email_enriched_at" timestamp`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
