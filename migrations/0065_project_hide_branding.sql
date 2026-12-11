-- Paid plans can hide the Waitimo attribution on the waitlist page, community
-- board and feedback widget. The flag lives on the project so one switch covers
-- every public surface it owns.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "hide_branding" boolean NOT NULL DEFAULT false;
