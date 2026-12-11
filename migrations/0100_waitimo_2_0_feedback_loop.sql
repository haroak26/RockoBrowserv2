-- Waitimo 2.0 Phase 2 feedback loop.
-- Adds member notification preferences, item followers and the member inbox.

SET search_path TO public;

ALTER TABLE "workspace_members"
  ADD COLUMN IF NOT EXISTS "notify_status_changes" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "notify_releases" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "email_opted_out_at" timestamptz;

ALTER TABLE "feedback_comments"
  ADD COLUMN IF NOT EXISTS "internal" boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "feedback_followers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "feedback_id" uuid NOT NULL REFERENCES "feedback_items"("id") ON DELETE CASCADE,
  "workspace_member_id" uuid REFERENCES "workspace_members"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "feedback_followers_feedback_member_idx"
  ON "feedback_followers" ("feedback_id", "workspace_member_id");
CREATE UNIQUE INDEX IF NOT EXISTS "feedback_followers_feedback_user_idx"
  ON "feedback_followers" ("feedback_id", "user_id");
CREATE INDEX IF NOT EXISTS "feedback_followers_feedback_idx"
  ON "feedback_followers" ("feedback_id");

CREATE TABLE IF NOT EXISTS "member_notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "member_id" uuid NOT NULL REFERENCES "workspace_members"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "title" text NOT NULL,
  "body" text,
  "href" text,
  "read_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "member_notifications_member_created_idx"
  ON "member_notifications" ("member_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "member_notifications_member_unread_idx"
  ON "member_notifications" ("member_id", "read_at");
