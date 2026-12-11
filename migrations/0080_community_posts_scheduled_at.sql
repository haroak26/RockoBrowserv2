-- Scheduled community feed posts stay hidden until their moment passes, the
-- same read-time rule as scheduled changelog entries.
SET search_path TO public;

ALTER TABLE "community_posts"
  ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp;
