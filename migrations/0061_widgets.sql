-- Embeddable feedback widget: one widget per project plus the submissions it
-- collects. Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS "widgets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "embed_key" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "open_count" integer DEFAULT 0 NOT NULL,
  "submission_count" integer DEFAULT 0 NOT NULL,
  "first_opened_at" timestamp,
  "last_opened_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "widgets_project_idx" ON "widgets" ("project_id");
CREATE UNIQUE INDEX IF NOT EXISTS "widgets_embed_key_idx" ON "widgets" ("embed_key");

CREATE TABLE IF NOT EXISTS "widget_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "widget_id" uuid NOT NULL REFERENCES "widgets"("id") ON DELETE CASCADE,
  "stack" text DEFAULT '' NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "widget_submissions_widget_idx" ON "widget_submissions" ("widget_id", "created_at" DESC);
