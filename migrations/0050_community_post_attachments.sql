-- Group posts and comments can carry file attachments. The files themselves live
-- in object storage and are referenced by their public /api/objects/... URL, so
-- the row only needs the metadata needed to render a link or an image preview.
ALTER TABLE "community_group_posts"
  ADD COLUMN IF NOT EXISTS "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE "community_group_post_comments"
  ADD COLUMN IF NOT EXISTS "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb;