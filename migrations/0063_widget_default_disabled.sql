-- The widget is now opt-in: new widgets start `disabled` and only get their
-- embed snippet after the owner enables them. Existing widgets keep whatever
-- state they already had (they were created when the snippet was always
-- available), so only the column default changes.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "widgets" ALTER COLUMN "status" SET DEFAULT 'disabled';
