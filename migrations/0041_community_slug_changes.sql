-- Community URL change history. Slugs are globally unique; owners on paid
-- plans may change theirs at most twice per rolling year.
ALTER TABLE "communities"
  ADD COLUMN IF NOT EXISTS "slug_changes" jsonb DEFAULT '[]'::jsonb NOT NULL;
