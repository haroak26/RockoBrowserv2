-- Project lifecycle values are now Preview and Production.
-- `prelaunch` becomes `preview`; `live` becomes `production`. The app's runtime
-- guard (ensureProjectPhaseSchema) performs the same backfill on startup, so an
-- environment that runs migrations late still normalises its rows.
ALTER TABLE "projects" ALTER COLUMN "phase" SET DEFAULT 'preview';
UPDATE "projects" SET "phase" = 'preview' WHERE "phase" = 'prelaunch';
UPDATE "projects" SET "phase" = 'production' WHERE "phase" = 'live';
