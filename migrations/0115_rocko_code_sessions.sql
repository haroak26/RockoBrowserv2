-- Durable opencode conversation history for Rocko Code workspaces.
-- Sandboxes are ephemeral; sessions are exported from opencode after every
-- turn and re-imported when a workspace gets a fresh sandbox.

CREATE TABLE IF NOT EXISTS "code_workspace_sessions" (
  "workspace_id" uuid NOT NULL REFERENCES "code_workspaces"("id") ON DELETE CASCADE,
  "id" text NOT NULL,
  "title" text NOT NULL,
  "data" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "synced_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("workspace_id", "id")
);

CREATE INDEX IF NOT EXISTS "code_workspace_sessions_updated_idx"
  ON "code_workspace_sessions" ("workspace_id", "updated_at" DESC);

INSERT INTO "schema_versions" ("version") VALUES (109)
ON CONFLICT ("version") DO NOTHING;
