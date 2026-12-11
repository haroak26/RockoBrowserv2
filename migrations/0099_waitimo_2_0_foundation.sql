-- Waitimo 2.0 Phase 1 foundation.
-- Adds the workspace-level member identity, the single feedback object, releases,
-- activity, email delivery, developer-platform and durable-job tables.
-- Old tables stay in place; dual-write and backfill land in the same phase.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS "workspace_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "name" text,
  "avatar_url" text,
  "source" text NOT NULL DEFAULT 'waitlist',
  "utm_source" text,
  "utm_medium" text,
  "utm_campaign" text,
  "utm_content" text,
  "utm_term" text,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "email_health" text NOT NULL DEFAULT 'unknown',
  "first_seen_at" timestamptz NOT NULL DEFAULT now(),
  "last_seen_at" timestamptz,
  "deleted_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_members_workspace_email_idx"
  ON "workspace_members" ("workspace_id", "email") WHERE "deleted_at" IS NULL;
CREATE INDEX IF NOT EXISTS "workspace_members_workspace_created_idx"
  ON "workspace_members" ("workspace_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "waitlist_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "waitlist_id" uuid NOT NULL REFERENCES "waitlists"("id") ON DELETE CASCADE,
  "workspace_member_id" uuid NOT NULL REFERENCES "workspace_members"("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'pending',
  "position" integer NOT NULL DEFAULT 0,
  "referral_code" text NOT NULL UNIQUE,
  "referred_by" text,
  "source" text,
  "fields" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "confirm_token" text,
  "confirm_token_expires_at" timestamptz,
  "unsubscribe_token" text NOT NULL,
  "confirmed_at" timestamptz,
  "unsubscribed_at" timestamptz,
  "ip_address" text,
  "legacy_member_id" uuid UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "waitlist_entries_waitlist_member_idx"
  ON "waitlist_entries" ("waitlist_id", "workspace_member_id");
CREATE INDEX IF NOT EXISTS "waitlist_entries_member_idx"
  ON "waitlist_entries" ("workspace_member_id");
CREATE INDEX IF NOT EXISTS "waitlist_entries_waitlist_created_idx"
  ON "waitlist_entries" ("waitlist_id", "created_at" DESC);

ALTER TABLE "member_accounts"
  ADD COLUMN IF NOT EXISTS "workspace_member_id" uuid
  REFERENCES "workspace_members"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS "member_accounts_workspace_member_idx"
  ON "member_accounts" ("workspace_member_id") WHERE "workspace_member_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "feedback_topics" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "color" text,
  "position" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "feedback_topics_workspace_slug_idx"
  ON "feedback_topics" ("workspace_id", "slug");
CREATE INDEX IF NOT EXISTS "feedback_topics_workspace_position_idx"
  ON "feedback_topics" ("workspace_id", "position");

CREATE TABLE IF NOT EXISTS "releases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "body" text NOT NULL DEFAULT '',
  "date" text NOT NULL,
  "tags" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "points" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "published" boolean NOT NULL DEFAULT false,
  "published_at" timestamptz,
  "scheduled_at" timestamptz,
  "legacy_changelog_entry_id" uuid UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "releases_workspace_date_idx"
  ON "releases" ("workspace_id", "date" DESC);
CREATE INDEX IF NOT EXISTS "releases_workspace_published_idx"
  ON "releases" ("workspace_id", "published", "scheduled_at");

CREATE TABLE IF NOT EXISTS "feedback_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "author_member_id" uuid REFERENCES "workspace_members"("id") ON DELETE SET NULL,
  "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_name" text,
  "anonymous" boolean NOT NULL DEFAULT false,
  "kind" text NOT NULL DEFAULT 'idea',
  "title" text NOT NULL,
  "body" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'under_review',
  "visibility" text NOT NULL DEFAULT 'public',
  "topic_id" uuid REFERENCES "feedback_topics"("id") ON DELETE SET NULL,
  "votes_count" integer NOT NULL DEFAULT 0,
  "comments_count" integer NOT NULL DEFAULT 0,
  "release_id" uuid REFERENCES "releases"("id") ON DELETE SET NULL,
  "pinned" boolean NOT NULL DEFAULT false,
  "scheduled_at" timestamptz,
  "hidden_at" timestamptz,
  "hidden_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "source" text NOT NULL DEFAULT 'member',
  "legacy_post_id" uuid UNIQUE,
  "legacy_feedback_item_id" uuid UNIQUE,
  "legacy_roadmap_item_id" uuid UNIQUE,
  "legacy_widget_submission_id" uuid UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "feedback_items_workspace_status_idx"
  ON "feedback_items" ("workspace_id", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "feedback_items_workspace_created_idx"
  ON "feedback_items" ("workspace_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "feedback_items_author_member_idx"
  ON "feedback_items" ("author_member_id");
CREATE INDEX IF NOT EXISTS "feedback_items_author_user_idx"
  ON "feedback_items" ("author_user_id");
CREATE INDEX IF NOT EXISTS "feedback_items_topic_idx"
  ON "feedback_items" ("topic_id");

CREATE TABLE IF NOT EXISTS "feedback_votes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "feedback_id" uuid NOT NULL REFERENCES "feedback_items"("id") ON DELETE CASCADE,
  "workspace_member_id" uuid REFERENCES "workspace_members"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "feedback_votes_feedback_member_idx"
  ON "feedback_votes" ("feedback_id", "workspace_member_id");
CREATE UNIQUE INDEX IF NOT EXISTS "feedback_votes_feedback_user_idx"
  ON "feedback_votes" ("feedback_id", "user_id");
CREATE INDEX IF NOT EXISTS "feedback_votes_member_idx"
  ON "feedback_votes" ("workspace_member_id");
CREATE INDEX IF NOT EXISTS "feedback_votes_user_idx"
  ON "feedback_votes" ("user_id");

CREATE TABLE IF NOT EXISTS "feedback_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "feedback_id" uuid NOT NULL REFERENCES "feedback_items"("id") ON DELETE CASCADE,
  "parent_id" uuid,
  "workspace_member_id" uuid REFERENCES "workspace_members"("id") ON DELETE SET NULL,
  "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "author_avatar_url" text,
  "anonymous" boolean NOT NULL DEFAULT false,
  "body" text NOT NULL DEFAULT '',
  "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "hidden_at" timestamptz,
  "legacy_comment_id" uuid UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "feedback_comments_parent_id_feedback_comments_id"
    FOREIGN KEY ("parent_id") REFERENCES "feedback_comments"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "feedback_comments_feedback_idx"
  ON "feedback_comments" ("feedback_id", "created_at" ASC);
CREATE INDEX IF NOT EXISTS "feedback_comments_parent_idx"
  ON "feedback_comments" ("parent_id");

CREATE TABLE IF NOT EXISTS "release_feedback" (
  "release_id" uuid NOT NULL REFERENCES "releases"("id") ON DELETE CASCADE,
  "feedback_id" uuid NOT NULL REFERENCES "feedback_items"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("release_id", "feedback_id")
);
CREATE INDEX IF NOT EXISTS "release_feedback_feedback_idx"
  ON "release_feedback" ("feedback_id");

CREATE TABLE IF NOT EXISTS "activity_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "member_id" uuid REFERENCES "workspace_members"("id") ON DELETE SET NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "type" text NOT NULL,
  "subject_type" text,
  "subject_id" uuid,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "activity_events_workspace_created_idx"
  ON "activity_events" ("workspace_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "activity_events_subject_idx"
  ON "activity_events" ("subject_type", "subject_id");

CREATE TABLE IF NOT EXISTS "email_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "member_id" uuid REFERENCES "workspace_members"("id") ON DELETE SET NULL,
  "type" text NOT NULL,
  "provider" text NOT NULL DEFAULT 'resend',
  "provider_message_id" text,
  "status" text NOT NULL DEFAULT 'queued',
  "error" text,
  "sent_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "email_deliveries_provider_message_idx"
  ON "email_deliveries" ("provider", "provider_message_id");
CREATE INDEX IF NOT EXISTS "email_deliveries_workspace_created_idx"
  ON "email_deliveries" ("workspace_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "email_deliveries_member_idx"
  ON "email_deliveries" ("member_id");

CREATE TABLE IF NOT EXISTS "email_suppressions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" text NOT NULL UNIQUE,
  "reason" text NOT NULL,
  "source" text,
  "workspace_id" uuid REFERENCES "projects"("id") ON DELETE SET NULL,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "email_suppressions_workspace_idx"
  ON "email_suppressions" ("workspace_id");

CREATE TABLE IF NOT EXISTS "api_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "key_hash" text NOT NULL UNIQUE,
  "key_prefix" text NOT NULL,
  "scopes" text[] NOT NULL DEFAULT '{}',
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "last_used_at" timestamptz,
  "expires_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "api_keys_workspace_idx" ON "api_keys" ("workspace_id");

CREATE TABLE IF NOT EXISTS "webhooks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "url" text NOT NULL,
  "secret" text NOT NULL,
  "events" text[] NOT NULL DEFAULT '{}',
  "active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "last_success_at" timestamptz,
  "last_failure_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "webhooks_workspace_active_idx"
  ON "webhooks" ("workspace_id", "active");

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "webhook_id" uuid NOT NULL REFERENCES "webhooks"("id") ON DELETE CASCADE,
  "event_id" uuid NOT NULL,
  "event_type" text NOT NULL,
  "payload" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "response_status" integer,
  "response_body" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "next_attempt_at" timestamptz,
  "delivered_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "webhook_deliveries_webhook_created_idx"
  ON "webhook_deliveries" ("webhook_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "webhook_deliveries_due_idx"
  ON "webhook_deliveries" ("status", "next_attempt_at");

CREATE TABLE IF NOT EXISTS "jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "type" text NOT NULL,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'pending',
  "run_at" timestamptz NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "locked_at" timestamptz,
  "locked_by" text,
  "last_error" text,
  "completed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "jobs_due_idx" ON "jobs" ("status", "run_at");
CREATE INDEX IF NOT EXISTS "jobs_type_status_idx" ON "jobs" ("type", "status");
