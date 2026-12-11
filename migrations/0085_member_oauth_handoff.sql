SET search_path TO public;

ALTER TABLE "subscriber_accounts"
  ADD COLUMN IF NOT EXISTS "oauth_handoff_token" text,
  ADD COLUMN IF NOT EXISTS "oauth_handoff_expires_at" timestamp;
