-- Collapse the three-stage lifecycle (collect → preview → production) into two
-- stages: collect and live. Preview and Production both meant "shipped", so
-- both map to live. The duplicate phase column is dropped; stage is now the
-- single source of truth. graduated_at stays because founding badges use it.
SET search_path TO public;

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "stage" text NOT NULL DEFAULT 'collect';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'projects'
      AND column_name = 'phase'
  ) THEN
    EXECUTE 'UPDATE "projects" SET "stage" = ''live'', "graduated_at" = coalesce("graduated_at", now()) WHERE "phase" = ''production''';
  END IF;
END $$;

UPDATE "projects"
SET "stage" = 'live',
    "graduated_at" = coalesce("graduated_at", now())
WHERE "stage" IN ('preview', 'production');

UPDATE "projects"
SET "graduated_at" = now()
WHERE "stage" = 'live'
  AND "graduated_at" IS NULL;

UPDATE "projects" SET "stage" = 'collect' WHERE "stage" NOT IN ('collect', 'live');

ALTER TABLE "projects"
  ALTER COLUMN "stage" SET DEFAULT 'collect';

ALTER TABLE "projects" DROP COLUMN IF EXISTS "phase";
