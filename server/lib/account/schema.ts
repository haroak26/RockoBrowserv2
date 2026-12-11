import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime schema guard for the recent-pages table. New deploys get
 * it from `drizzle-kit push`/`migrate`; drifted environments that missed the
 * migration would otherwise fail every visit write.
 */
let userSessionVersionEnsured: Promise<void> | undefined;

/**
 * Drifted databases that missed 0076 would otherwise never invalidate old
 * product sessions after a password change. The column is cheap and safe to
 * add on boot.
 */
export function ensureUserSessionVersionSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  userSessionVersionEnsured ??= (async () => {
    await db.execute(sql`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "session_version" integer NOT NULL DEFAULT 0
    `);
  })().catch((error) => {
    userSessionVersionEnsured = undefined;
    throw error;
  });
  return userSessionVersionEnsured;
}

let accountKindEnsured: Promise<void> | undefined;

/**
 * WaitBase account kind. Existing users predate the split and are full
 * Rocko accounts, so the column default must remain `waitimo`.
 */
export function ensureAccountKindSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  accountKindEnsured ??= (async () => {
    await db.execute(sql`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "account_kind" text NOT NULL DEFAULT 'waitimo'
    `);
    await db.execute(sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'users_account_kind_check'
            AND conrelid = 'public.users'::regclass
        ) THEN
          ALTER TABLE "users"
            ADD CONSTRAINT "users_account_kind_check"
            CHECK ("account_kind" IN ('devbase', 'waitimo'));
        END IF;
      END $$;
    `);
  })().catch((error) => {
    accountKindEnsured = undefined;
    throw error;
  });
  return accountKindEnsured;
}

let uiPreferencesEnsured: Promise<void> | undefined;

/** Sidebar and other app-shell preferences saved on leave, not per click. */
export function ensureUserUiPreferencesSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  uiPreferencesEnsured ??= (async () => {
    await db.execute(sql`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "ui_preferences" jsonb NOT NULL DEFAULT '{}'::jsonb
    `);
  })().catch((error) => {
    uiPreferencesEnsured = undefined;
    throw error;
  });
  return uiPreferencesEnsured;
}

let recentPagesEnsured: Promise<void> | undefined;

export function ensureRecentPagesSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  recentPagesEnsured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "user_recent_pages" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "path" text NOT NULL,
        "label" text NOT NULL,
        "visited_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS "user_recent_pages_user_path_idx"
      ON "user_recent_pages" ("user_id", "path")
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS "user_recent_pages_visited_idx"
      ON "user_recent_pages" ("user_id", "visited_at")
    `);
  })().catch((error) => {
    recentPagesEnsured = undefined;
    throw error;
  });
  return recentPagesEnsured;
}

let usernameChangeEnsured: Promise<void> | undefined;

/**
 * One-time username change for Google sign-ups. The backfill is idempotent:
 * `username_changed_at` records that the allowance was used, so a boot after
 * a db:push that created the column without the data migration still grants
 * the change once, and never again.
 */
export function ensureUsernameChangeSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  usernameChangeEnsured ??= (async () => {
    await db.execute(sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'users'
            AND column_name = 'username_change_allowed'
        ) THEN
          ALTER TABLE "users"
            ADD COLUMN "username_change_allowed" boolean NOT NULL DEFAULT false;
        END IF;

        IF NOT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'users'
            AND column_name = 'username_changed_at'
        ) THEN
          ALTER TABLE "users"
            ADD COLUMN "username_changed_at" timestamp;
        END IF;

        UPDATE "users"
          SET "username_change_allowed" = true
          WHERE "password" LIKE 'oauth_%'
            AND "username_change_allowed" = false
            AND "username_changed_at" IS NULL;
      END $$;
    `);
  })().catch((error) => {
    usernameChangeEnsured = undefined;
    throw error;
  });
  return usernameChangeEnsured;
}
