-- Stack launches now carry their own media, can have no audience goal
-- (users_needed = 0), and collect real upvotes and comments.
SET search_path TO public;

ALTER TABLE "featured_launches"
  ADD COLUMN IF NOT EXISTS "image_urls" jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS "featured_launch_votes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "launch_id" uuid NOT NULL REFERENCES "featured_launches"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "featured_launch_votes_launch_user_idx"
  ON "featured_launch_votes" ("launch_id", "user_id");
CREATE INDEX IF NOT EXISTS "featured_launch_votes_launch_idx"
  ON "featured_launch_votes" ("launch_id");

CREATE TABLE IF NOT EXISTS "featured_launch_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "launch_id" uuid NOT NULL REFERENCES "featured_launches"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "author_avatar_url" text,
  "body" text NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "featured_launch_comments_launch_idx"
  ON "featured_launch_comments" ("launch_id", "created_at");
