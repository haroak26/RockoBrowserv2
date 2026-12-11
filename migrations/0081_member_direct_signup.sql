-- Direct member signups. Production communities let people join from the
-- member auth page instead of a waitlist; the flag distinguishes those accounts
-- from waitlist-linked applicants so access checks stay strict.
SET search_path TO public;

ALTER TABLE "subscriber_accounts"
  ADD COLUMN IF NOT EXISTS "direct_member" boolean NOT NULL DEFAULT false;
