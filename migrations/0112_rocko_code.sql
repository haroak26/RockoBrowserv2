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

INSERT INTO "schema_versions" ("version") VALUES (106)
ON CONFLICT ("version") DO NOTHING;
