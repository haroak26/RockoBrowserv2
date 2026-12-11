-- Signup abuse controls + account-linked DevBase newsletter.
SET search_path TO public;

-- Email-only tombstone after account deletion. No name/profile data is kept.
CREATE TABLE IF NOT EXISTS "account_deletion_holds" (
  "email" text PRIMARY KEY,
  "deleted_at" timestamp NOT NULL DEFAULT now(),
  "expires_at" timestamp NOT NULL
);
CREATE INDEX IF NOT EXISTS "account_deletion_holds_expires_idx"
  ON "account_deletion_holds" ("expires_at");

-- Permanent blocklist. This table is deliberately never auto-purged.
CREATE TABLE IF NOT EXISTS "blocked_signup_emails" (
  "email" text PRIMARY KEY,
  "reason" text NOT NULL DEFAULT 'signup_within_deletion_hold',
  "created_at" timestamp NOT NULL DEFAULT now()
);

-- Existing accounts are full Waitimo accounts, so the first value is true.
-- New rows default to false and the app sets the value from the account kind.
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "devbase_newsletter_subscribed" boolean NOT NULL DEFAULT true;
ALTER TABLE "users"
  ALTER COLUMN "devbase_newsletter_subscribed" SET DEFAULT false;
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "devbase_newsletter_frequency" text NOT NULL DEFAULT 'weekly';

UPDATE "users"
SET "devbase_newsletter_subscribed" = true,
    "devbase_newsletter_frequency" = 'weekly'
WHERE "account_kind" = 'waitimo'
  AND ("devbase_newsletter_subscribed" = false OR "devbase_newsletter_frequency" <> 'weekly');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_devbase_newsletter_frequency_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_devbase_newsletter_frequency_check"
      CHECK ("devbase_newsletter_frequency" IN ('daily', 'weekly'));
  END IF;
END $$;

-- Public newsletter signups, linked to an account once the email matches.
CREATE TABLE IF NOT EXISTS "devbase_newsletter_subscribers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" text NOT NULL UNIQUE,
  "name" text,
  "frequency" text NOT NULL DEFAULT 'weekly',
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "source" text NOT NULL DEFAULT 'public',
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "devbase_newsletter_subscribers_frequency_check"
    CHECK ("frequency" IN ('daily', 'weekly'))
);

CREATE INDEX IF NOT EXISTS "devbase_newsletter_subscribers_user_idx"
  ON "devbase_newsletter_subscribers" ("user_id");
