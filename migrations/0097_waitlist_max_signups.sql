-- One hard signup cap per waitlist, shared with the DevBase launch goal.
SET search_path TO public;

ALTER TABLE "waitlists"
  ADD COLUMN IF NOT EXISTS "max_signups" integer;

-- Existing launch goals become the hard cap so the launch editor and the
-- waitlist publish page read the same number.
UPDATE "waitlists" w
SET "max_signups" = fl."users_needed"
FROM "featured_launches" fl
WHERE fl."waitlist_id" = w."id"
  AND fl."users_needed" > 0
  AND w."max_signups" IS NULL;
