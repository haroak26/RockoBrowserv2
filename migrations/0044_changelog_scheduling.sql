-- Scheduled changelog entries: a future timestamp keeps the entry hidden from
-- the public board until it passes, so owners can write ahead of time.
ALTER TABLE "community_changelog_entries"
  ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp;
