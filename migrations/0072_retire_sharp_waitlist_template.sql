-- Retire the sharp Classic template. `waitlists.template` is the public
-- contract, so rows and stored configs move to the rounded Waitimo Classic.
-- Idempotent so it is safe to re-run after db:push.

SET search_path TO public;

ALTER TABLE "waitlists" ALTER COLUMN "template" SET DEFAULT 'round';

UPDATE "waitlists" SET "template" = 'round' WHERE "template" IN ('classic', 'ledger');
UPDATE "waitlists" SET "template" = 'launch' WHERE "template" IN ('showcase', 'enterprise', 'atelier', 'signal');

UPDATE "waitlists"
  SET "config" = jsonb_set("config", '{template}', '"round"')
  WHERE "config" ->> 'template' IN ('classic', 'ledger');

UPDATE "waitlists"
  SET "config" = jsonb_set("config", '{template}', '"launch"')
  WHERE "config" ->> 'template' IN ('showcase', 'enterprise', 'atelier', 'signal');
