CREATE TABLE IF NOT EXISTS "broadcasts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "subject" text DEFAULT '' NOT NULL,
  "preheader" text DEFAULT '' NOT NULL,
  "headline" text DEFAULT '' NOT NULL,
  "body_html" text DEFAULT '' NOT NULL,
  "cta_label" text DEFAULT '' NOT NULL,
  "cta_url" text DEFAULT '' NOT NULL,
  "audience" jsonb DEFAULT '{"kind":"all"}'::jsonb NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "scheduled_for" timestamp,
  "sent_at" timestamp,
  "recipient_count" integer DEFAULT 0 NOT NULL,
  "open_count" integer DEFAULT 0 NOT NULL,
  "click_count" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "broadcasts_project_idx" ON "broadcasts" ("project_id", "updated_at" DESC);
CREATE INDEX IF NOT EXISTS "broadcasts_due_idx" ON "broadcasts" ("status", "scheduled_for");

CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "broadcast_id" uuid NOT NULL REFERENCES "broadcasts"("id") ON DELETE CASCADE,
  "subscriber_id" uuid NOT NULL REFERENCES "waitlist_subscribers"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "name" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "error" text,
  "sent_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_subscriber_idx" ON "broadcast_recipients" ("broadcast_id", "subscriber_id");
CREATE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_idx" ON "broadcast_recipients" ("broadcast_id", "created_at" DESC);
