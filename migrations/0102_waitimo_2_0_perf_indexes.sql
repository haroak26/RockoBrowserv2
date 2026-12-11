-- Phase 3 performance indexes.
--
-- These cover the access checks, token lookups, Stripe reconciliation and
-- feedback inbox paths that still scan. Expression indexes make the
-- `lower(email)` joins usable without a risky email rewrite in production.
SET search_path TO public;

-- Workspace membership and owner lookups.
CREATE INDEX IF NOT EXISTS "project_members_user_status_idx"
  ON "project_members" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "project_members_lower_email_idx"
  ON "project_members" (lower("email"));

-- Product account auth tokens.
CREATE INDEX IF NOT EXISTS "users_email_verification_token_idx"
  ON "users" ("email_verification_token")
  WHERE "email_verification_token" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "users_pending_email_token_idx"
  ON "users" ("pending_email_token")
  WHERE "pending_email_token" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "users_password_reset_token_idx"
  ON "users" ("password_reset_token")
  WHERE "password_reset_token" IS NOT NULL;

-- Member account auth tokens.
CREATE INDEX IF NOT EXISTS "member_accounts_password_reset_token_idx"
  ON "member_accounts" ("password_reset_token")
  WHERE "password_reset_token" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "member_accounts_magic_token_idx"
  ON "member_accounts" ("magic_token")
  WHERE "magic_token" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "member_accounts_oauth_handoff_token_idx"
  ON "member_accounts" ("oauth_handoff_token")
  WHERE "oauth_handoff_token" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "member_accounts_lower_email_idx"
  ON "member_accounts" (lower("email"));

-- Stripe reconciliation uses the customer and subscription IDs.
CREATE INDEX IF NOT EXISTS "subscriptions_stripe_customer_idx"
  ON "subscriptions" ("stripe_customer_id")
  WHERE "stripe_customer_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "subscriptions_stripe_subscription_idx"
  ON "subscriptions" ("stripe_subscription_id")
  WHERE "stripe_subscription_id" IS NOT NULL;

-- Legacy email joins still normalize at query time.
CREATE INDEX IF NOT EXISTS "members_lower_email_idx"
  ON "members" (lower("email"));
CREATE INDEX IF NOT EXISTS "community_group_members_lower_email_idx"
  ON "community_group_members" (lower("email"));

-- Feedback inbox visibility filters.
CREATE INDEX IF NOT EXISTS "feedback_items_workspace_visibility_created_idx"
  ON "feedback_items" ("workspace_id", "visibility", "created_at" DESC);

INSERT INTO "schema_versions" ("version") VALUES (102)
ON CONFLICT ("version") DO NOTHING;
