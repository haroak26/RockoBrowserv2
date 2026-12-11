-- Product sessions carry the account version they were minted with. Password
-- changes and resets bump the version, which invalidates every older cookie —
-- including sessions that were never recorded in user_sessions.
SET search_path TO public;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "session_version" integer NOT NULL DEFAULT 0;
