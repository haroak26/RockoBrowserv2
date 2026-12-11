-- Durable Rocko Code file mirror. The sandbox remains the execution surface,
-- but source files are mirrored to Postgres so the editor and file browser can
-- survive a paused or destroyed Daytona sandbox.

CREATE TABLE IF NOT EXISTS "code_workspace_files" (
  "workspace_id" uuid NOT NULL REFERENCES "code_workspaces"("id") ON DELETE CASCADE,
  "path" text NOT NULL,
  "content" text NOT NULL,
  "encoding" text NOT NULL DEFAULT 'utf8',
  "size_bytes" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "synced_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("workspace_id", "path")
);

CREATE INDEX IF NOT EXISTS "code_workspace_files_updated_idx"
  ON "code_workspace_files" ("workspace_id", "updated_at" DESC);

INSERT INTO "schema_versions" ("version") VALUES (110)
ON CONFLICT ("version") DO NOTHING;
