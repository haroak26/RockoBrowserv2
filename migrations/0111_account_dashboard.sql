CREATE TABLE IF NOT EXISTS "dashboard_email_highlights" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "gmail_message_id" text NOT NULL,
  "thread_id" text,
  "from_name" text,
  "from_email" text,
  "subject" text,
  "snippet" text,
  "received_at" timestamp with time zone,
  "importance_score" integer NOT NULL DEFAULT 0,
  "needs_review" boolean NOT NULL DEFAULT true,
  "category" text,
  "reason" text,
  "suggested_action" text,
  "status" text NOT NULL DEFAULT 'new',
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "dashboard_email_highlights_user_message_idx"
  ON "dashboard_email_highlights" ("user_id", "gmail_message_id");

CREATE INDEX IF NOT EXISTS "dashboard_email_highlights_review_idx"
  ON "dashboard_email_highlights" ("user_id", "status", "importance_score" DESC, "received_at" DESC);

CREATE TABLE IF NOT EXISTS "dashboard_sync_state" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "gmail_last_scan_at" timestamp with time zone,
  "gmail_backfill_done" boolean NOT NULL DEFAULT false,
  "calendar_last_refresh_at" timestamp with time zone,
  "calendar_events" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "suggestions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "suggestions_updated_at" timestamp with time zone,
  "dashboard_last_seen_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
