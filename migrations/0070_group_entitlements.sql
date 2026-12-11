ALTER TABLE "community_groups" ADD COLUMN IF NOT EXISTS "features" jsonb NOT NULL DEFAULT '[]'::jsonb;
DROP TABLE IF EXISTS "api_integrations";
DROP TABLE IF EXISTS "community_post_comment_likes";
