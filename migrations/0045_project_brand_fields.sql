-- Project brand identity: a short tagline and a longer description shown
-- alongside the project name and logo.
ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "tagline" text,
  ADD COLUMN IF NOT EXISTS "description" text;
