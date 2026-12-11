ALTER TABLE "code_workspaces"
  ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'github',
  ADD COLUMN IF NOT EXISTS "app_id" uuid;

CREATE INDEX IF NOT EXISTS "code_workspaces_app_idx"
  ON "code_workspaces" ("app_id");

CREATE TABLE IF NOT EXISTS "code_apps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "workspace_id" uuid NOT NULL REFERENCES "code_workspaces"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "template" text NOT NULL DEFAULT 'fullstack',
  "template_version" text NOT NULL DEFAULT '1.0.0',
  "status" text NOT NULL DEFAULT 'draft',
  "status_detail" text,
  "last_error" text,
  "spec" jsonb,
  "stages" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "preview_port" integer NOT NULL DEFAULT 5173,
  "api_port" integer NOT NULL DEFAULT 5000,
  "web_port" integer NOT NULL DEFAULT 5173,
  "opencode_port" integer NOT NULL DEFAULT 4096,
  "preview_url" text,
  "last_checks" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_opened_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "code_apps_user_slug_idx"
  ON "code_apps" ("user_id", "slug");

CREATE UNIQUE INDEX IF NOT EXISTS "code_apps_workspace_idx"
  ON "code_apps" ("workspace_id");

CREATE INDEX IF NOT EXISTS "code_apps_user_updated_idx"
  ON "code_apps" ("user_id", "updated_at" DESC);

CREATE TABLE IF NOT EXISTS "code_app_secrets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "app_id" uuid NOT NULL REFERENCES "code_apps"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "value_encrypted" text NOT NULL,
  "builtin" boolean NOT NULL DEFAULT false,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "code_app_secrets_app_key_idx"
  ON "code_app_secrets" ("app_id", "key");

CREATE TABLE IF NOT EXISTS "code_app_builds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "app_id" uuid NOT NULL REFERENCES "code_apps"("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'pending',
  "stages" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "code_app_builds_app_idx"
  ON "code_app_builds" ("app_id", "started_at" DESC);

CREATE TABLE IF NOT EXISTS "code_app_checkpoints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "app_id" uuid NOT NULL REFERENCES "code_apps"("id") ON DELETE CASCADE,
  "label" text NOT NULL,
  "stage" text,
  "sha" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "code_app_checkpoints_app_idx"
  ON "code_app_checkpoints" ("app_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "code_app_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "app_id" uuid NOT NULL REFERENCES "code_apps"("id") ON DELETE CASCADE,
  "object_path" text NOT NULL,
  "size_bytes" integer NOT NULL DEFAULT 0,
  "includes_db" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "code_app_snapshots_app_idx"
  ON "code_app_snapshots" ("app_id", "created_at" DESC);

INSERT INTO "schema_versions" ("version") VALUES (107)
ON CONFLICT ("version") DO NOTHING;
