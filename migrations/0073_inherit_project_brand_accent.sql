-- Public pages inherit the workspace brand colour. Pages created before that
-- inheritance still carry the built-in Waitimo green; adopt the workspace
-- colour for them once. Owner-customised accents are left untouched.
-- Idempotent so it is safe to re-run after db:push.

SET search_path TO public;

UPDATE "waitlists" w
SET "config" = jsonb_set(w."config", '{brand,accent}', to_jsonb(p."brand_color"))
FROM "projects" p
WHERE w."project_id" = p."id"
  AND lower(w."config" #>> '{brand,accent}') = '#698f3f'
  AND lower(p."brand_color") <> '#698f3f';

UPDATE "communities" c
SET "config" = jsonb_set(c."config", '{accent}', to_jsonb(p."brand_color"))
FROM "projects" p
WHERE c."project_id" = p."id"
  AND lower(c."config" ->> 'accent') = '#698f3f'
  AND lower(p."brand_color") <> '#698f3f';
