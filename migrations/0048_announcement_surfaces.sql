-- Announcements can target the community page, the waitlist page, or both.
ALTER TABLE "announcements"
  ADD COLUMN IF NOT EXISTS "surfaces" jsonb NOT NULL DEFAULT '["community"]'::jsonb;
