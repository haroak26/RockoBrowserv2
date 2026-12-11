-- Auth0 and Google identity columns are no longer used: authentication is
-- fully in-house (scrypt password hashes in `users.password`). Idempotent so
-- it is safe to re-run / db:push over.
SET search_path TO public;

ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_auth0_id_unique";
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_google_id_unique";
ALTER TABLE "users" DROP COLUMN IF EXISTS "auth0_id";
ALTER TABLE "users" DROP COLUMN IF EXISTS "google_id";
