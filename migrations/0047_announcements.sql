-- Project announcements: shown at the top of the community and optionally
-- emailed to approved members when published.
CREATE TABLE IF NOT EXISTS "announcements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "email_members" boolean NOT NULL DEFAULT true,
  "email_sent_at" timestamp,
  "created_by" uuid,
  "published_at" timestamp,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "announcements_project_idx" ON "announcements" ("project_id", "created_at" DESC);
