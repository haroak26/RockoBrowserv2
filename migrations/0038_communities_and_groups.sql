-- Communities + community groups.
-- Hand-written to match server/lib/community/schema.ts (the runtime guard
-- keeps drifted environments working; the journal is repaired separately).

CREATE TABLE IF NOT EXISTS "communities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "published_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "communities_project_idx" ON "communities" ("project_id");
CREATE UNIQUE INDEX IF NOT EXISTS "communities_slug_idx" ON "communities" ("slug");

-- Waitlists feed one project community; confirmed subscribers join it.
ALTER TABLE "waitlists" ADD COLUMN IF NOT EXISTS "community_id" uuid;
DO $$ BEGIN
  ALTER TABLE "waitlists"
    ADD CONSTRAINT "waitlists_community_id_fkey"
    FOREIGN KEY ("community_id") REFERENCES "communities"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "waitlists_community_idx" ON "waitlists" ("community_id");

ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "community_status" text DEFAULT 'none' NOT NULL;
ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "community_rejection_reason" text;
ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "community_reviewed_at" timestamp;
ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "community_reviewed_by" uuid;
ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "community_joined_at" timestamp;
CREATE INDEX IF NOT EXISTS "waitlist_subscribers_community_idx" ON "waitlist_subscribers" ("community_status", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "community_groups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "description" text,
  "color" text DEFAULT '#f97316' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "community_groups_community_idx" ON "community_groups" ("community_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "community_group_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL REFERENCES "community_groups"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "name" text,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "status" text DEFAULT 'invited' NOT NULL,
  "invited_at" timestamp DEFAULT now() NOT NULL,
  "joined_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "community_group_members_email_idx" ON "community_group_members" ("group_id", "email");
CREATE INDEX IF NOT EXISTS "community_group_members_lookup_idx" ON "community_group_members" ("email", "status");

CREATE TABLE IF NOT EXISTS "community_group_posts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL REFERENCES "community_groups"("id") ON DELETE CASCADE,
  "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "author_avatar_url" text,
  "title" text,
  "body" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "community_group_posts_group_idx" ON "community_group_posts" ("group_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "community_group_post_likes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "community_group_posts"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "community_group_post_likes_post_user_idx" ON "community_group_post_likes" ("post_id", "user_id");

CREATE TABLE IF NOT EXISTS "community_group_post_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "community_group_posts"("id") ON DELETE CASCADE,
  "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "author_avatar_url" text,
  "body" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "community_group_post_comments_post_idx" ON "community_group_post_comments" ("post_id", "created_at" ASC);
