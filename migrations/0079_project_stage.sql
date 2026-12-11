-- Workspace-wide lifecycle stage. Existing production workspaces are marked
-- production; everything else starts at collect. The stage is independent from
-- the legacy preview/production phase, which stays in sync for public surfaces.
SET search_path TO public;

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "stage" text NOT NULL DEFAULT 'collect';

UPDATE "projects"
SET "stage" = 'production'
WHERE "phase" = 'production'
  AND "stage" <> 'production';

ALTER TABLE "projects"
  ALTER COLUMN "stage" SET DEFAULT 'collect';
