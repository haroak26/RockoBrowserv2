import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime schema guard for the workspace brand columns.
 * `drizzle-kit push`/`migrate` also apply these (migrations/0045), but drifted
 * environments that missed the migration would otherwise fail every project
 * insert/update — dropping the onboarding tagline and description on the floor.
 */
let ensured: Promise<void> | undefined;

export function ensureProjectBrandSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "tagline" text`);
    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "description" text`);
    await db.execute(
      sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "hide_branding" boolean NOT NULL DEFAULT false`,
    );
    await db.execute(
      sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "brand_color" text NOT NULL DEFAULT '#000000'`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}

let rewardsEnsured: Promise<void> | undefined;

/** Idempotent guard for the referral rewards column on `projects`. */
export function ensureProjectRewardsSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  rewardsEnsured ??= (async () => {
    await db.execute(
      sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "rewards" jsonb NOT NULL DEFAULT '{"status":"draft","rewards":[]}'::jsonb`,
    );
  })().catch((error) => {
    rewardsEnsured = undefined;
    throw error;
  });
  return rewardsEnsured;
}

let firstMemberEnsured: Promise<void> | undefined;

/** Idempotent guard for the one-time first-member milestone columns. */
export function ensureProjectFirstMemberSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  firstMemberEnsured ??= (async () => {
    await db.execute(
      sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "first_member_at" timestamp`,
    );
    await db.execute(
      sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "first_member_celebrated_at" timestamp`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "projects_owner_idx" ON "projects" ("owner_id")`,
    );
    await db.execute(sql`
      DO $$
      BEGIN
        IF to_regclass('public.members') IS NOT NULL THEN
          UPDATE "projects" p
          SET "first_member_at" = existing.first_confirmed_at,
              "first_member_celebrated_at" = existing.first_confirmed_at
          FROM (
            SELECT w."project_id", MIN(COALESCE(s."confirmed_at", s."created_at")) AS first_confirmed_at
            FROM "members" s
            JOIN "waitlists" w ON w."id" = s."waitlist_id"
            WHERE s."status" = 'confirmed'
            GROUP BY w."project_id"
          ) existing
          WHERE p."id" = existing."project_id"
            AND p."first_member_at" IS NULL;
        END IF;
      END $$;
    `);
  })().catch((error) => {
    firstMemberEnsured = undefined;
    throw error;
  });
  return firstMemberEnsured;
}

let stageEnsured: Promise<void> | undefined;

/**
 * Idempotent guard for the two-stage workspace lifecycle. `collect` builds the
 * list; `live` is the shipped product. Older rows stored `preview` or
 * `production` (and kept a duplicate `phase` column) — both collapse to `live`
 * so there is one source of truth. `graduated_at` is stamped on the first move
 * to live and survives moving back to collect, because founding badges derive
 * from it.
 */
export function ensureProjectStageSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  stageEnsured ??= (async () => {
    await db.execute(
      sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "stage" text NOT NULL DEFAULT 'collect'`,
    );
    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "graduated_at" timestamp`);
    // Older environments may still have the retired phase column. Map it
    // before dropping it so a production workspace never falls back to collect.
    await db.execute(sql`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'projects'
            AND column_name = 'phase'
        ) THEN
          EXECUTE 'UPDATE "projects" SET "stage" = ''live'', "graduated_at" = coalesce("graduated_at", now()) WHERE "phase" = ''production''';
        END IF;
      END $$;
    `);
    await db.execute(
      sql`UPDATE "projects" SET "stage" = 'live', "graduated_at" = coalesce("graduated_at", now()) WHERE "stage" IN ('preview', 'production')`,
    );
    await db.execute(
      sql`UPDATE "projects" SET "graduated_at" = now() WHERE "stage" = 'live' AND "graduated_at" IS NULL`,
    );
    await db.execute(sql`UPDATE "projects" SET "stage" = 'collect' WHERE "stage" NOT IN ('collect', 'live')`);
    await db.execute(sql`ALTER TABLE "projects" ALTER COLUMN "stage" SET DEFAULT 'collect'`);
  })().catch((error) => {
    stageEnsured = undefined;
    throw error;
  });
  return stageEnsured;
}
