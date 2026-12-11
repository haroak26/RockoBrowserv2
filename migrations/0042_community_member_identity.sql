-- Community members are waitlist subscribers, not product users.
-- Track when sign-in details were last sent so we can guarantee delivery,
-- and let group post likes come from either identity.
ALTER TABLE "subscriber_accounts"
  ADD COLUMN IF NOT EXISTS "credentials_sent_at" timestamp;

ALTER TABLE "community_group_post_likes"
  ALTER COLUMN "user_id" DROP NOT NULL;

ALTER TABLE "community_group_post_likes"
  ADD COLUMN IF NOT EXISTS "subscriber_id" uuid REFERENCES "subscriber_accounts"("id") ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS "community_group_post_likes_post_subscriber_idx"
  ON "community_group_post_likes" ("post_id", "subscriber_id");
