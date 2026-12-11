-- The widget became opt-in (migration 0063), but widgets created under the
-- old flow are sitting in `pending` without the owner ever choosing to enable
-- them — the dashboard would skip the opt-in screen for those projects. Reset
-- them so every owner gets the enable option. `connected` installs are left
-- alone: someone really did open those widgets on a live site.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

UPDATE "widgets" SET "status" = 'disabled' WHERE "status" = 'pending';
