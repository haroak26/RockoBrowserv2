-- Launching a community is a separate step from saving or publishing it.
-- A community is a private, read-only beta until launch; the first launch
-- makes it public and turns member posting on.
SET search_path TO public;

ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "launched_at" timestamp;

-- Every board that existed before launch semantics shipped is live today.
-- Stamp those rows (created before the release cutoff) plus any older
-- public/writable board. Boards created after the cutoff stay pre-launch
-- unless they are already public and writable. The marker table makes this
-- data backfill one-time, so re-running the migration can never launch
-- boards created later.
CREATE TABLE IF NOT EXISTS "community_launch_backfill" (
  "id" boolean PRIMARY KEY DEFAULT true CHECK ("id"),
  "ran_at" timestamp NOT NULL DEFAULT now()
);

WITH marker AS (
  INSERT INTO "community_launch_backfill" ("id")
  VALUES (true)
  ON CONFLICT ("id") DO NOTHING
  RETURNING "id"
)
UPDATE "communities"
SET "launched_at" = COALESCE("published_at", "created_at")
WHERE "launched_at" IS NULL
  AND EXISTS (SELECT 1 FROM marker)
  AND (
    "created_at" < TIMESTAMP '2026-10-24 00:00:00'
    OR COALESCE((config->>'membersCanPost')::boolean, false)
    OR COALESCE(config->>'visibility', '') = 'public'
  );
