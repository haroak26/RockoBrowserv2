-- Auth0 identity mapping for the /auth/v2 flow.
--
-- `auth0_id` stores the Auth0 `sub` claim (e.g. "auth0|...", "google-oauth2|...").
-- Legacy rows keep NULL until the account is lazily migrated on its first
-- successful v2 login. Idempotent so it is safe to re-run / db:push over.
SET search_path TO public;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "auth0_id" text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_auth0_id_unique'
  ) THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_auth0_id_unique" UNIQUE ("auth0_id");
  END IF;
END $$;
