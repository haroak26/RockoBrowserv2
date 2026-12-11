ALTER TABLE "subscriber_accounts" ADD COLUMN IF NOT EXISTS "must_change_password" boolean DEFAULT false NOT NULL;
ALTER TABLE "subscriber_accounts" ADD COLUMN IF NOT EXISTS "password_changed_at" timestamp;
ALTER TABLE "subscriber_accounts" ADD COLUMN IF NOT EXISTS "password_reset_token" text;
ALTER TABLE "subscriber_accounts" ADD COLUMN IF NOT EXISTS "password_reset_expires_at" timestamp;
ALTER TABLE "subscriber_accounts" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 0 NOT NULL;

-- Accounts holding an emailed temporary password must set a real one on their
-- next sign-in. Accounts that already chose a password are untouched.
UPDATE "subscriber_accounts"
SET "must_change_password" = true
WHERE "credentials_sent_at" IS NOT NULL AND "password_changed_at" IS NULL;
