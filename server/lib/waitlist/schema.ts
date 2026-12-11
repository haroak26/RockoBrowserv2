import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime schema guard for waitlists and their subscribers.
 * `drizzle-kit push`/`migrate` also apply these (migrations/0032), but every
 * statement is IF NOT EXISTS so drifted environments still work.
 */
let ensured: Promise<void> | undefined;

/**
 * Waitlist slugs are unique per workspace, never globally. Some long-lived
 * databases still carry the old global index after the workspace scoping
 * migration, so repair it on demand before retrying a conflicting insert.
 */
export async function ensureWorkspaceScopedWaitlistSlugs(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return;
  await db.execute(sql`ALTER TABLE "waitlists" DROP CONSTRAINT IF EXISTS "waitlists_slug_unique"`);
  await db.execute(sql`DROP INDEX IF EXISTS "waitlists_slug_idx"`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "waitlists_project_slug_idx" ON "waitlists" ("project_id", "slug")`);
}

export function ensureWaitlistSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    // Migration 0096 renamed this table. Rename it here too so an environment
    // that missed the migration does not get an empty `members` table created
    // beside `waitlist_subscribers`, hiding every existing subscriber.
    await db.execute(sql`
      DO $$ BEGIN
        IF to_regclass('public.waitlist_subscribers') IS NOT NULL
          AND to_regclass('public.members') IS NULL THEN
          ALTER TABLE "waitlist_subscribers" RENAME TO "members";
        END IF;
      EXCEPTION
        WHEN undefined_table THEN NULL;
        WHEN duplicate_table THEN NULL;
      END $$;
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "waitlists" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "name" text NOT NULL,
        "slug" text NOT NULL,
        "template" text DEFAULT 'round' NOT NULL,
        "status" text DEFAULT 'draft' NOT NULL,
        "max_signups" integer,
        "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "published_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await ensureWorkspaceScopedWaitlistSlugs();
    await db.execute(sql`ALTER TABLE "waitlists" ADD COLUMN IF NOT EXISTS "max_signups" integer`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "waitlists_project_idx" ON "waitlists" ("project_id")`);
    // Waitlists can feed a community; the FK is added by ensureCommunitySchema
    // (communities may not exist yet when this guard runs first).
    await db.execute(sql`ALTER TABLE "waitlists" ADD COLUMN IF NOT EXISTS "community_id" uuid`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "waitlists_community_idx" ON "waitlists" ("community_id")`);
    // 0035 renamed the templates; keep the default correct on drifted databases.
    await db.execute(sql`ALTER TABLE "waitlists" ALTER COLUMN "template" SET DEFAULT 'round'`);
    // Retire templates that are no longer offered. Databases provisioned with
    // db:push never ran the data migrations, so rows and stored configs still
    // carrying the old ids are healed here on startup.
    await db.execute(
      sql`UPDATE "waitlists" SET "template" = 'round' WHERE "template" IN ('classic', 'ledger')`,
    );
    await db.execute(
      sql`UPDATE "waitlists" SET "template" = 'launch' WHERE "template" IN ('showcase', 'enterprise', 'atelier', 'signal')`,
    );
    await db.execute(
      sql`UPDATE "waitlists" SET "config" = jsonb_set("config", '{template}', '"round"') WHERE "config" ->> 'template' IN ('classic', 'ledger')`,
    );
    await db.execute(
      sql`UPDATE "waitlists" SET "config" = jsonb_set("config", '{template}', '"launch"') WHERE "config" ->> 'template' IN ('showcase', 'enterprise', 'atelier', 'signal')`,
    );

    // One-time backfill: pages created before brand inheritance still carry
    // the built-in Rocko green. Adopt the workspace colour where it differs.
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "data_repairs" (
        "key" text PRIMARY KEY,
        "applied_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    const waitlistBrandRepair = await db.execute(
      sql`SELECT 1 FROM "data_repairs" WHERE "key" = 'waitlist-brand-accent-v1' LIMIT 1`,
    );
    if (waitlistBrandRepair.rows.length === 0) {
      await db.execute(sql`
        UPDATE "waitlists" w
        SET "config" = jsonb_set(w."config", '{brand,accent}', to_jsonb(p."brand_color"))
        FROM "projects" p
        WHERE w."project_id" = p."id"
          AND lower(w."config" #>> '{brand,accent}') = '#698f3f'
          AND lower(p."brand_color") <> '#698f3f'
      `);
      await db.execute(
        sql`INSERT INTO "data_repairs" ("key") VALUES ('waitlist-brand-accent-v1') ON CONFLICT DO NOTHING`,
      );
    }

    // Parallel instances can both pass IF NOT EXISTS and race on the composite
    // type in pg_type; treat the loser as success.
    await db.execute(sql`
      DO $$ BEGIN
        CREATE TABLE IF NOT EXISTS "members" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "waitlist_id" uuid NOT NULL REFERENCES "waitlists"("id") ON DELETE CASCADE,
          "email" text NOT NULL,
          "name" text,
          "fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
          "position" integer DEFAULT 0 NOT NULL,
          "join_order" integer DEFAULT 0 NOT NULL,
          "referral_code" text NOT NULL,
          "referred_by" text,
          "source" text,
          "status" text DEFAULT 'pending' NOT NULL,
          "confirm_token" text,
          "confirm_token_expires_at" timestamp,
          "confirmed_at" timestamp,
          "unsubscribed_at" timestamp,
          "unsubscribe_token" text NOT NULL,
          "ip_address" text,
          "created_at" timestamp DEFAULT now() NOT NULL
        );
      EXCEPTION
        WHEN duplicate_table OR unique_violation THEN NULL;
      END $$;
    `);
    // Drifted environments may predate the immutable join order. Positions
    // written before it existed were plain join order, so copy them once.
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "join_order" integer NOT NULL DEFAULT 0`);
    await db.execute(sql`UPDATE "members" SET "join_order" = "position" WHERE "join_order" = 0`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "members_join_order_idx" ON "members" ("waitlist_id", "join_order")`);
    // Drifted environments may predate the confirmation columns.
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "confirm_token" text`);
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "confirm_token_expires_at" timestamp`);
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "unsubscribed_at" timestamp`);
    // Community membership columns (one workspace community; waitlists feed it).
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "community_status" text DEFAULT 'none' NOT NULL`);
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "community_rejection_reason" text`);
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "community_reviewed_at" timestamp`);
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "community_reviewed_by" uuid`);
    await db.execute(sql`ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "community_joined_at" timestamp`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "members_referral_code_idx" ON "members" ("referral_code")`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "members_email_idx" ON "members" ("waitlist_id", "email")`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "members_waitlist_idx" ON "members" ("waitlist_id", "created_at" DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "members_referral_idx" ON "members" ("referral_code")`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "members_status_idx" ON "members" ("waitlist_id", "status", "created_at" DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "members_referred_by_idx" ON "members" ("referred_by")`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "members_community_idx" ON "members" ("community_status", "created_at" DESC)`);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
