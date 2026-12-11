-- Rename the built-in templates: Ledger → Classic, Atelier → Showcase,
-- Signal → Enterprise. `waitlists.template` is the public contract, so
-- existing rows are remapped in place.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "waitlists" ALTER COLUMN "template" SET DEFAULT 'classic';

UPDATE "waitlists" SET "template" = 'classic' WHERE "template" = 'ledger';
UPDATE "waitlists" SET "template" = 'showcase' WHERE "template" = 'atelier';
UPDATE "waitlists" SET "template" = 'enterprise' WHERE "template" = 'signal';
