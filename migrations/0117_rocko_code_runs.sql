-- One row per dev-server run (start → stop) for a Rocko Code workspace.
-- Each run owns its own log file in the sandbox, so the console can show
-- past output and clear it without touching the current run.

CREATE TABLE IF NOT EXISTS "code_workspace_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "code_workspaces"("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'starting',
  "log_path" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ready_at" timestamp with time zone,
  "stopped_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "code_workspace_runs_workspace_idx"
  ON "code_workspace_runs" ("workspace_id", "started_at" DESC);

INSERT INTO "schema_versions" ("version") VALUES (111)
ON CONFLICT ("version") DO NOTHING;
