import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

let ensured: Promise<void> | undefined;

export function ensureRockoCodeSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    // Older builds used a different `github_installations` table for repo
    // installs. `CREATE TABLE IF NOT EXISTS` would silently keep that legacy
    // layout and every Rocko Code query would fail on missing columns.
    await db.execute(sql`
      DO $$
      BEGIN
        IF to_regclass('public.github_installations') IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'github_installations'
              AND column_name = 'avatar_url'
          )
        THEN
          DROP TABLE "public"."github_installations" CASCADE;
        END IF;
      END
      $$;
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "github_installations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "installation_id" text NOT NULL,
        "account_login" text NOT NULL,
        "account_type" text NOT NULL DEFAULT 'User',
        "avatar_url" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "github_installations_user_installation_idx" ON "github_installations" ("user_id", "installation_id")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "github_installations_user_idx" ON "github_installations" ("user_id", "updated_at" DESC)`,
    );
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "code_workspaces" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "installation_id" text NOT NULL,
        "repo_owner" text NOT NULL,
        "repo_name" text NOT NULL,
        "repo_full_name" text NOT NULL,
        "default_branch" text NOT NULL DEFAULT 'main',
        "branch" text NOT NULL DEFAULT 'main',
        "sandbox_id" text,
        "active_session_id" text,
        "status" text NOT NULL DEFAULT 'creating',
        "status_detail" text,
        "last_error" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        "last_opened_at" timestamp with time zone
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "code_workspaces_user_repo_branch_idx" ON "code_workspaces" ("user_id", "repo_full_name", "branch")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "code_workspaces_user_updated_idx" ON "code_workspaces" ("user_id", "updated_at" DESC)`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}

let filesEnsured: Promise<void> | undefined;

/**
 * Idempotent guard for the durable file mirror.
 *
 * The mirror table ships in migration 0116 and its `kind` column in 0119.
 * A drifted environment that missed them would fail every file read and
 * write — the exact failure the mirror exists to prevent — so the table is
 * created here as well.
 */
export function ensureCodeFileSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  filesEnsured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "code_workspace_files" (
        "workspace_id" uuid NOT NULL REFERENCES "code_workspaces"("id") ON DELETE CASCADE,
        "path" text NOT NULL,
        "content" text NOT NULL,
        "encoding" text NOT NULL DEFAULT 'utf8',
        "kind" text NOT NULL DEFAULT 'file',
        "size_bytes" integer NOT NULL DEFAULT 0,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        "synced_at" timestamp with time zone DEFAULT now() NOT NULL,
        PRIMARY KEY ("workspace_id", "path")
      )
    `);
    await db.execute(
      sql`ALTER TABLE "code_workspace_files" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'file'`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "code_workspace_files_updated_idx" ON "code_workspace_files" ("workspace_id", "updated_at" DESC)`,
    );
  })().catch((error) => {
    filesEnsured = undefined;
    throw error;
  });
  return filesEnsured;
}
