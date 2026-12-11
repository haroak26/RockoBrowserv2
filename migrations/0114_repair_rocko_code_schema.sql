-- Repair databases where the legacy `github_installations` table (repository
-- installs) still existed when 0112_rocko_code ran. 0112 used
-- `CREATE TABLE IF NOT EXISTS`, so it silently kept the incompatible layout
-- and `/api/code/status` failed with `column "avatar_url" does not exist`.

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

CREATE TABLE IF NOT EXISTS "github_installations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "installation_id" text NOT NULL,
  "account_login" text NOT NULL,
  "account_type" text NOT NULL DEFAULT 'User',
  "avatar_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "github_installations_user_installation_idx"
  ON "github_installations" ("user_id", "installation_id");

CREATE INDEX IF NOT EXISTS "github_installations_user_idx"
  ON "github_installations" ("user_id", "updated_at" DESC);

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
  "kind" text NOT NULL DEFAULT 'github',
  "app_id" uuid,
  "status" text NOT NULL DEFAULT 'creating',
  "status_detail" text,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_opened_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "code_workspaces_user_repo_branch_idx"
  ON "code_workspaces" ("user_id", "repo_full_name", "branch");

CREATE INDEX IF NOT EXISTS "code_workspaces_user_updated_idx"
  ON "code_workspaces" ("user_id", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "code_workspaces_app_idx"
  ON "code_workspaces" ("app_id");

INSERT INTO "schema_versions" ("version") VALUES (108)
ON CONFLICT ("version") DO NOTHING;
