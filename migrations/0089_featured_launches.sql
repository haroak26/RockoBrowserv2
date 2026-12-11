-- Waitimo Featured: owners can list published waitlists on the public launch
-- page with their own launch title, description and target audience size.
SET search_path TO public;

CREATE TABLE IF NOT EXISTS "featured_settings" (
  "project_id" uuid PRIMARY KEY REFERENCES "projects"("id") ON DELETE CASCADE,
  "enabled" boolean NOT NULL DEFAULT false,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "featured_launches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "waitlist_id" uuid NOT NULL REFERENCES "waitlists"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "users_needed" integer NOT NULL DEFAULT 100,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "featured_launches_waitlist_idx" ON "featured_launches" ("waitlist_id");
CREATE INDEX IF NOT EXISTS "featured_launches_project_idx" ON "featured_launches" ("project_id", "created_at" DESC);
