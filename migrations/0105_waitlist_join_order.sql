-- Waitlist queue positions are enforced ranks: join_order stays immutable and
-- `position` is recalculated as rewards and referrals move members up/down.
SET search_path TO public;

ALTER TABLE "members"
  ADD COLUMN IF NOT EXISTS "join_order" integer NOT NULL DEFAULT 0;

UPDATE "members"
SET "join_order" = "position"
WHERE "join_order" = 0;

CREATE INDEX IF NOT EXISTS "members_join_order_idx" ON "members" ("waitlist_id", "join_order");

INSERT INTO "schema_versions" ("version") VALUES (104);
