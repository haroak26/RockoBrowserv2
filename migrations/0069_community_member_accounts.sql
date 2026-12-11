-- Member logins are per community, not global. The same email in two
-- communities is two accounts with independent passwords; multiple waitlists
-- that feed one community share that community's account.
--
-- Existing accounts were global. Give each one the community of its warmest
-- membership, duplicate it for every other community the address belongs to
-- (keeping the old password hash so nobody is locked out), then swap the
-- global email index for the community-scoped one. Idempotent so it is safe to
-- re-run / db:push over.

SET search_path TO public;

ALTER TABLE "subscriber_accounts" ADD COLUMN IF NOT EXISTS "community_id" uuid;

DO $$ BEGIN
  ALTER TABLE "subscriber_accounts"
    ADD CONSTRAINT "subscriber_accounts_community_id_fkey"
    FOREIGN KEY ("community_id") REFERENCES "communities"("id") ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_table THEN NULL;
END $$;

-- The old global uniqueness rule must go before an email can own one account
-- per community.
DROP INDEX IF EXISTS "subscriber_accounts_email_idx";

-- Primary community for each existing account: approved first, then newest.
UPDATE "subscriber_accounts" sa
SET "community_id" = picked.community_id
FROM (
  SELECT
    lower(ws."email") AS email,
    (array_agg(w."community_id" ORDER BY
      (ws."community_status" = 'approved') DESC,
      ws."community_joined_at" DESC NULLS LAST,
      ws."created_at" DESC
    ))[1] AS community_id
  FROM "waitlist_subscribers" ws
  INNER JOIN "waitlists" w ON w."id" = ws."waitlist_id"
  WHERE w."community_id" IS NOT NULL
    AND ws."status" = 'confirmed'
  GROUP BY lower(ws."email")
) picked
WHERE sa."community_id" IS NULL
  AND lower(sa."email") = picked.email;

-- One account per community the address actually belongs to. Copies keep the
-- password the member already has and start with a clean session/token state.
INSERT INTO "subscriber_accounts" (
  "community_id", "email", "name", "avatar_url", "password", "status",
  "email_verified_at", "credentials_sent_at", "must_change_password",
  "password_changed_at", "session_version", "last_login_at",
  "created_at", "updated_at"
)
SELECT
  memberships.community_id,
  sa."email",
  sa."name",
  sa."avatar_url",
  sa."password",
  sa."status",
  sa."email_verified_at",
  sa."credentials_sent_at",
  sa."must_change_password",
  sa."password_changed_at",
  0,
  sa."last_login_at",
  sa."created_at",
  now()
FROM "subscriber_accounts" sa
INNER JOIN (
  SELECT DISTINCT lower(ws."email") AS email, w."community_id"
  FROM "waitlist_subscribers" ws
  INNER JOIN "waitlists" w ON w."id" = ws."waitlist_id"
  WHERE w."community_id" IS NOT NULL
    AND ws."status" = 'confirmed'
) memberships ON memberships.email = lower(sa."email")
WHERE sa."community_id" IS NOT NULL
  AND memberships.community_id <> sa."community_id"
  AND NOT EXISTS (
    SELECT 1 FROM "subscriber_accounts" existing
    WHERE existing."community_id" = memberships.community_id
      AND existing."email" = sa."email"
  );

CREATE UNIQUE INDEX IF NOT EXISTS "subscriber_accounts_community_email_idx"
  ON "subscriber_accounts" ("community_id", "email");
CREATE INDEX IF NOT EXISTS "subscriber_accounts_email_idx"
  ON "subscriber_accounts" ("email");

-- Auto sign-in between communities no longer applies: each board has its own
-- login. Drop the cross-community preference table.
DROP TABLE IF EXISTS "subscriber_community_access";
