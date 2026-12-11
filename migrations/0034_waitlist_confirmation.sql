-- Waitlist double opt-in: confirmation tokens, unsubscribe timestamps, indexes.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "confirm_token" text;
ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "confirm_token_expires_at" timestamp;
ALTER TABLE "waitlist_subscribers" ADD COLUMN IF NOT EXISTS "unsubscribed_at" timestamp;

-- Subscribers collected before double opt-in never received a confirmation
-- email, so grandfather them as confirmed rather than leaving them pending.
UPDATE "waitlist_subscribers"
SET "status" = 'confirmed',
    "confirmed_at" = COALESCE("confirmed_at", "created_at")
WHERE "status" = 'pending'
  AND "confirm_token" IS NULL
  AND "confirmed_at" IS NULL;

CREATE INDEX IF NOT EXISTS "waitlist_subscribers_status_idx"
  ON "waitlist_subscribers" ("waitlist_id", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "waitlist_subscribers_referred_by_idx"
  ON "waitlist_subscribers" ("referred_by");
