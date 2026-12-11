-- Community feed posts. The table itself was previously only created by the
-- runtime guard (server/lib/community/schema.ts), so a migrated database never
-- had it. Creating it here with IF NOT EXISTS keeps both paths in step.

CREATE TABLE IF NOT EXISTS "community_posts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "title" text NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "tag" text DEFAULT 'Feedback' NOT NULL,
  "status" text DEFAULT 'new' NOT NULL,
  "votes" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "community_posts_community_idx"
  ON "community_posts" ("community_id", "created_at" DESC);

-- Members (not just the owner) write the public feed, and may post without
-- showing their name. The author foreign keys are kept either way so an author
-- can still delete their own post.
ALTER TABLE "community_posts"
  ADD COLUMN IF NOT EXISTS "subscriber_id" uuid REFERENCES "subscriber_accounts"("id") ON DELETE SET NULL;
ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "author_avatar_url" text;
ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "anonymous" boolean NOT NULL DEFAULT false;
ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false;

-- Attachment files live in object storage and are referenced by their public
-- /api/objects/... URL; the row only carries the metadata needed to render them.
ALTER TABLE "community_posts"
  ADD COLUMN IF NOT EXISTS "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Likes and comments on feed posts, mirroring the group-stream tables. One of
-- user_id/subscriber_id is always set so an identity can only like a post once.
CREATE TABLE IF NOT EXISTS "community_post_likes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "community_posts"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "subscriber_id" uuid REFERENCES "subscriber_accounts"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "community_post_likes_post_user_idx"
  ON "community_post_likes" ("post_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "community_post_likes_post_subscriber_idx"
  ON "community_post_likes" ("post_id", "subscriber_id");

-- Comments thread through parent_id, which points at the comment being replied
-- to (not always the root) so replies can nest.
CREATE TABLE IF NOT EXISTS "community_post_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "community_posts"("id") ON DELETE CASCADE,
  "parent_id" uuid,
  "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "subscriber_id" uuid REFERENCES "subscriber_accounts"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "author_avatar_url" text,
  "anonymous" boolean DEFAULT false NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "community_post_comments_post_idx"
  ON "community_post_comments" ("post_id", "created_at" ASC);
CREATE INDEX IF NOT EXISTS "community_post_comments_parent_idx"
  ON "community_post_comments" ("parent_id");

DO $$ BEGIN
  ALTER TABLE "community_post_comments"
    ADD CONSTRAINT "community_post_comments_parent_id_community_post_comments_id"
    FOREIGN KEY ("parent_id") REFERENCES "community_post_comments"("id") ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_table THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "community_post_comment_likes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "comment_id" uuid NOT NULL REFERENCES "community_post_comments"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "subscriber_id" uuid REFERENCES "subscriber_accounts"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "community_post_comment_likes_comment_user_idx"
  ON "community_post_comment_likes" ("comment_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "community_post_comment_likes_comment_subscriber_idx"
  ON "community_post_comment_likes" ("comment_id", "subscriber_id");
