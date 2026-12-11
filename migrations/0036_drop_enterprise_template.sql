-- Retire the Enterprise template: existing pages fall back to Showcase.
-- `waitlists.template` is the public contract, so rows and stored configs are
-- remapped in place. Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

UPDATE "waitlists" SET "template" = 'showcase' WHERE "template" = 'enterprise';

UPDATE "waitlists"
  SET "config" = jsonb_set("config", '{template}', '"showcase"')
  WHERE "config" ->> 'template' = 'enterprise';
