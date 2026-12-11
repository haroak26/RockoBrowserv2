-- Singleton internal-ops credential + sign-in history.
--
-- The credential row is enforced to a single row by the CHECK constraint, so
-- admin access cannot be granted by inserting more rows. The password is
-- stored two ways: a salted scrypt hash (used for verification) and an
-- AES-256-GCM encrypted copy (as requested; only decryptable with the same
-- ENCRYPTION_KEY that produced it).
--
-- Fill in the email yourself:
--   UPDATE platform_admin SET email = 'you@example.com', updated_at = now() WHERE id = 1;
--
-- Neon roles default to an empty search_path, so qualify the schema explicitly.
SET search_path TO public;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "account_status" text NOT NULL DEFAULT 'active';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "account_status_reason" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "account_status_changed_at" timestamp;

DROP TABLE IF EXISTS "staff_login_challenges";
DROP TABLE IF EXISTS "platform_staff";

CREATE TABLE IF NOT EXISTS "platform_admin" (
  "id" integer PRIMARY KEY DEFAULT 1,
  "email" text,
  "password_hash" text NOT NULL,
  "password_enc" text,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "label" text,
  "last_login_at" timestamp,
  "last_verified_at" timestamp,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "platform_admin_singleton" CHECK ("id" = 1)
);

CREATE TABLE IF NOT EXISTS "admin_login_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "code_hash" text NOT NULL,
  "expires_at" timestamp NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "consumed_at" timestamp,
  "ip_address" text,
  "user_agent" text,
  "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "admin_login_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "success" boolean NOT NULL DEFAULT true,
  "failure_reason" text,
  "browser" text,
  "os" text,
  "device" text,
  "ip_address" text,
  "location" text,
  "user_agent" text,
  "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "admin_login_challenges_user_idx" ON "admin_login_challenges" ("user_id");
CREATE INDEX IF NOT EXISTS "admin_login_challenges_expiry_idx" ON "admin_login_challenges" ("expires_at");
CREATE INDEX IF NOT EXISTS "admin_login_events_created_idx" ON "admin_login_events" ("created_at");

INSERT INTO "platform_admin" ("id", "email", "password_hash", "password_enc", "label")
VALUES (1, NULL, 'admin_unusable', NULL, 'owner')
ON CONFLICT ("id") DO NOTHING;
