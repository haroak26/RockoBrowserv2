-- Communities have no draft state: one board per project, always public. A few
-- legacy rows created before auto-publish were left in draft and never
-- appeared at /c/:slug. Publish every non-published row; idempotent so it is
-- safe to re-run / db:push over.

SET search_path TO public;

UPDATE "communities"
SET "status" = 'published',
    "published_at" = COALESCE("published_at", "updated_at", now()),
    "updated_at" = now()
WHERE "status" <> 'published';
