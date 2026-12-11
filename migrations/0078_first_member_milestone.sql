-- One-time first-member milestone: a single email to the owner and a one-time
-- celebration the next time they open the app.
SET search_path TO public;

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "first_member_at" timestamp;

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "first_member_celebrated_at" timestamp;

CREATE INDEX IF NOT EXISTS "projects_owner_idx" ON "projects" ("owner_id");

-- Workspaces that already had members before this feature shipped must not
-- treat their next confirmation as a "first member" (or replay a retro popup).
UPDATE "projects" p
SET "first_member_at" = existing.first_confirmed_at,
    "first_member_celebrated_at" = existing.first_confirmed_at
FROM (
  SELECT w."project_id", MIN(COALESCE(s."confirmed_at", s."created_at")) AS first_confirmed_at
  FROM "waitlist_subscribers" s
  JOIN "waitlists" w ON w."id" = s."waitlist_id"
  WHERE s."status" = 'confirmed'
  GROUP BY w."project_id"
) existing
WHERE p."id" = existing."project_id"
  AND p."first_member_at" IS NULL;
