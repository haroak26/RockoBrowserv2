CREATE TABLE IF NOT EXISTS "rockbot_runs" (
  "id" text PRIMARY KEY,
  "owner_key" text NOT NULL,
  "chat_id" text NOT NULL,
  "message_id" text NOT NULL,
  "turn_id" text,
  "status" text NOT NULL DEFAULT 'running',
  "events" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "rockbot_runs_owner_chat_idx"
  ON "rockbot_runs" ("owner_key", "chat_id", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "rockbot_runs_status_idx"
  ON "rockbot_runs" ("status", "updated_at" DESC);
