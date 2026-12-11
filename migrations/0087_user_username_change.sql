-- Google sign-ups get a generated handle, so let them change it once from
-- account settings. Password sign-ups keep the handle they chose themselves.
SET search_path TO public;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "username_change_allowed" boolean NOT NULL DEFAULT false;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "username_changed_at" timestamp;

UPDATE "users"
  SET "username_change_allowed" = true
  WHERE "password" LIKE 'oauth_%'
    AND "username_change_allowed" = false
    AND "username_changed_at" IS NULL;
