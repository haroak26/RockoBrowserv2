import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime schema guard for community member accounts. Mirrors the
 * waitlist/community guards so environments that have not run migration 0069
 * still work after a deploy.
 */
let ensured: Promise<void> | undefined;

export function ensureMemberSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    // Migration 0096 renamed this table. Rename it here too so an environment
    // that missed the migration does not get an empty `member_accounts` table
    // created beside `subscriber_accounts`, stranding every existing login.
    await db.execute(sql`
      DO $$ BEGIN
        IF to_regclass('public.subscriber_accounts') IS NOT NULL
          AND to_regclass('public.member_accounts') IS NULL THEN
          ALTER TABLE "subscriber_accounts" RENAME TO "member_accounts";
        END IF;
      EXCEPTION
        WHEN undefined_table THEN NULL;
        WHEN duplicate_table THEN NULL;
      END $$;
    `);
    await db.execute(sql`
      DO $$ BEGIN
        CREATE TABLE IF NOT EXISTS "member_accounts" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "community_id" uuid,
          "email" text NOT NULL,
          "name" text,
          "avatar_url" text,
          "password" text NOT NULL,
          "status" text DEFAULT 'active' NOT NULL,
          "email_verified_at" timestamp DEFAULT now() NOT NULL,
          "credentials_sent_at" timestamp,
          "magic_token" text,
          "magic_token_expires_at" timestamp,
          "oauth_handoff_token" text,
          "oauth_handoff_expires_at" timestamp,
          "last_login_at" timestamp,
          "created_at" timestamp DEFAULT now() NOT NULL,
          "updated_at" timestamp DEFAULT now() NOT NULL
        );
      EXCEPTION
        WHEN duplicate_table OR unique_violation THEN NULL;
      END $$;
    `);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "community_id" uuid`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "credentials_sent_at" timestamp`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "avatar_url" text`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "must_change_password" boolean DEFAULT false NOT NULL`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "password_changed_at" timestamp`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "password_reset_token" text`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "password_reset_expires_at" timestamp`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 0 NOT NULL`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "direct_member" boolean DEFAULT false NOT NULL`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "oauth_handoff_token" text`);
    await db.execute(sql`ALTER TABLE "member_accounts" ADD COLUMN IF NOT EXISTS "oauth_handoff_expires_at" timestamp`);

    // Deleting a community must not leave orphaned member accounts behind.
    await db.execute(sql`
      DO $$ BEGIN
        ALTER TABLE "member_accounts"
          ADD CONSTRAINT "member_accounts_community_id_fkey"
          FOREIGN KEY ("community_id") REFERENCES "communities"("id") ON DELETE CASCADE;
      EXCEPTION
        WHEN duplicate_object THEN NULL;
        WHEN undefined_table THEN NULL;
      END $$
    `);

    // Accounts belong to one community; the same email may exist in several.
    await db.execute(sql`DROP INDEX IF EXISTS "member_accounts_email_idx"`);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "member_accounts_community_email_idx" ON "member_accounts" ("community_id", "email")`,
    );
    // Multi-instance deploys and parallel test files can race this rebuild.
    // `IF NOT EXISTS` alone still loses the race inside PostgreSQL's catalog.
    await db.execute(sql`
      DO $$ BEGIN
        CREATE INDEX IF NOT EXISTS "member_accounts_email_idx" ON "member_accounts" ("email");
      EXCEPTION
        WHEN duplicate_table THEN NULL;
        WHEN duplicate_object THEN NULL;
        WHEN unique_violation THEN NULL;
      END $$
    `);

    // Accounts created before logins became community-scoped have no
    // community. Assign the community of their warmest membership and copy
    // the account once per other community they belong to, so a deploy that
    // has not run migration 0069 yet does not strand existing members.
    // Safe to re-run: only NULL rows move and copies use NOT EXISTS.
    await db.execute(sql`
      DO $$
      BEGIN
        IF to_regclass('public.communities') IS NULL
          OR to_regclass('public.waitlists') IS NULL
          OR to_regclass('public.members') IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'waitlists' AND column_name = 'community_id'
          )
          OR NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'members' AND column_name = 'community_status'
          )
        THEN
          RETURN;
        END IF;

        UPDATE "member_accounts" sa
        SET "community_id" = picked.community_id
        FROM (
          SELECT
            lower(ws."email") AS email,
            (array_agg(w."community_id" ORDER BY
              (ws."community_status" = 'approved') DESC,
              ws."community_joined_at" DESC NULLS LAST,
              ws."created_at" DESC
            ))[1] AS community_id
          FROM "members" ws
          INNER JOIN "waitlists" w ON w."id" = ws."waitlist_id"
          WHERE w."community_id" IS NOT NULL
            AND ws."status" = 'confirmed'
          GROUP BY lower(ws."email")
        ) picked
        WHERE sa."community_id" IS NULL
          AND lower(sa."email") = picked.email
          AND NOT EXISTS (
            SELECT 1 FROM "member_accounts" existing
            WHERE existing."community_id" = picked.community_id
              AND existing."email" = sa."email"
          );

        INSERT INTO "member_accounts" (
          "community_id", "email", "name", "avatar_url", "password", "status",
          "email_verified_at", "credentials_sent_at", "must_change_password",
          "password_changed_at", "session_version", "last_login_at",
          "created_at", "updated_at"
        )
        SELECT
          memberships.community_id,
          sa."email",
          sa."name",
          sa."avatar_url",
          sa."password",
          sa."status",
          sa."email_verified_at",
          sa."credentials_sent_at",
          sa."must_change_password",
          sa."password_changed_at",
          0,
          sa."last_login_at",
          sa."created_at",
          now()
        FROM "member_accounts" sa
        INNER JOIN (
          SELECT DISTINCT lower(ws."email") AS email, w."community_id"
          FROM "members" ws
          INNER JOIN "waitlists" w ON w."id" = ws."waitlist_id"
          WHERE w."community_id" IS NOT NULL
            AND ws."status" = 'confirmed'
        ) memberships ON memberships.email = lower(sa."email")
        WHERE sa."community_id" IS NOT NULL
          AND memberships.community_id <> sa."community_id"
          AND NOT EXISTS (
            SELECT 1 FROM "member_accounts" existing
            WHERE existing."community_id" = memberships.community_id
              AND existing."email" = sa."email"
          );
      END $$;
    `);

    // Cross-community auto sign-in is gone: each board signs in on its own.
    await db.execute(sql`DROP TABLE IF EXISTS "subscriber_community_access"`);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
