-- Graduation: a project starts as a beta and graduates to a live product.
-- `graduated_at` is stamped the first time a project graduates and survives a
-- reopen so founding members keep their badge.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "phase" text NOT NULL DEFAULT 'prelaunch';
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "graduated_at" timestamp;
