-- Billing moves from accounts to projects: each project gets its own Stripe
-- customer and subscription. Existing account subscriptions are re-pointed at
-- the owner's oldest project. `user_id` stays (now nullable and no longer
-- unique) so rows whose owner has no project yet can still be reconciled by
-- webhooks and cancelled when the account is deleted.
--
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "project_id" uuid;

UPDATE "subscriptions" s
SET "project_id" = (
  SELECT p."id" FROM "projects" p
  WHERE p."owner_id" = s."user_id"
  ORDER BY p."created_at" ASC, p."id" ASC
  LIMIT 1
)
WHERE s."project_id" IS NULL
  AND EXISTS (SELECT 1 FROM "projects" p WHERE p."owner_id" = s."user_id");

ALTER TABLE "subscriptions" ALTER COLUMN "user_id" DROP NOT NULL;

ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_user_id_unique";

DO $$ BEGIN
  ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_project_id_projects_id_fk"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "subscriptions_project_id_unique" ON "subscriptions" ("project_id");
