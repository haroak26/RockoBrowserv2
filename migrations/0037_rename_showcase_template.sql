-- Rename the Showcase template to Launch. `waitlists.template` is the public
-- contract, so rows and stored configs are remapped in place. Idempotent so it
-- is safe to re-run / db:push over.

SET search_path TO public;

UPDATE "waitlists" SET "template" = 'launch' WHERE "template" = 'showcase';

UPDATE "waitlists"
  SET "config" = jsonb_set("config", '{template}', '"launch"')
  WHERE "config" ->> 'template' = 'showcase';
