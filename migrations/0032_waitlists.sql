-- Waitlist pages: configurable signup pages deployed at /w/<slug>.
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS "waitlists" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "template" text DEFAULT 'ledger' NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "published_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "waitlists_slug_idx" ON "waitlists" ("slug");
CREATE INDEX IF NOT EXISTS "waitlists_workspace_idx" ON "waitlists" ("workspace_id");

CREATE TABLE IF NOT EXISTS "waitlist_subscribers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "waitlist_id" uuid NOT NULL REFERENCES "waitlists"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "name" text,
  "fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "referral_code" text NOT NULL,
  "referred_by" text,
  "source" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "confirmed_at" timestamp,
  "unsubscribe_token" text NOT NULL,
  "ip_address" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "waitlist_subscribers_referral_code_idx" ON "waitlist_subscribers" ("referral_code");
CREATE UNIQUE INDEX IF NOT EXISTS "waitlist_subscribers_email_idx" ON "waitlist_subscribers" ("waitlist_id", "email");
CREATE INDEX IF NOT EXISTS "waitlist_subscribers_waitlist_idx" ON "waitlist_subscribers" ("waitlist_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "waitlist_subscribers_referral_idx" ON "waitlist_subscribers" ("referral_code");
