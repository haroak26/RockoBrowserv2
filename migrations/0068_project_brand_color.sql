-- Projects own a public brand colour used by the widget and other surfaces.
-- Existing rows start black (not the Waitimo brand) so public accents are
-- neutral until the owner sets or autofills a colour.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "brand_color" text NOT NULL DEFAULT '#000000';
