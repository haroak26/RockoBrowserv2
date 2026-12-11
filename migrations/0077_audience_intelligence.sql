-- Silent audience intelligence for members who verified their email with OTP.
-- Verification and enrichment run on the server and never send the member mail.
SET search_path TO public;

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "audience_settings" jsonb NOT NULL
  DEFAULT '{"checkDeliverability":true,"blockDisposable":true,"flagRisky":true,"enrichProfiles":true,"overwriteEnrichment":false}'::jsonb;

ALTER TABLE "waitlist_subscribers"
  ADD COLUMN IF NOT EXISTS "email_health" text NOT NULL DEFAULT 'unknown';
ALTER TABLE "waitlist_subscribers"
  ADD COLUMN IF NOT EXISTS "email_health_reason" text;
ALTER TABLE "waitlist_subscribers"
  ADD COLUMN IF NOT EXISTS "email_health_score" integer;
ALTER TABLE "waitlist_subscribers"
  ADD COLUMN IF NOT EXISTS "email_health_checked_at" timestamp;
ALTER TABLE "waitlist_subscribers"
  ADD COLUMN IF NOT EXISTS "email_enrichment" jsonb;
ALTER TABLE "waitlist_subscribers"
  ADD COLUMN IF NOT EXISTS "email_enriched_at" timestamp;
