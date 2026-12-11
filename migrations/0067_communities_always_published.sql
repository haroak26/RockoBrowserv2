-- Communities have no draft state: a board is live as soon as it is saved.
-- Publish any remaining legacy row and make 'published' the column default so
-- raw inserts can never reintroduce a draft. Idempotent like 0066.

SET search_path TO public;

UPDATE "communities"
SET "status" = 'published',
    "published_at" = COALESCE("published_at", "updated_at", now()),
    "updated_at" = now()
WHERE "status" <> 'published';

ALTER TABLE "communities" ALTER COLUMN "status" SET DEFAULT 'published';
