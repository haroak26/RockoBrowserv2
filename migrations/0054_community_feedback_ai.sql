CREATE TABLE IF NOT EXISTS "community_feedback_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "source_post_id" uuid REFERENCES "community_posts"("id") ON DELETE SET NULL,
  "kind" text DEFAULT 'feedback' NOT NULL,
  "title" text DEFAULT '' NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "author_name" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'new' NOT NULL,
  "votes" integer DEFAULT 0 NOT NULL,
  "origin" text DEFAULT 'manual' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "community_feedback_community_idx" ON "community_feedback_items" ("community_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "community_feedback_source_idx" ON "community_feedback_items" ("source_post_id");
CREATE UNIQUE INDEX IF NOT EXISTS "community_feedback_source_kind_idx" ON "community_feedback_items" ("source_post_id", "kind") WHERE "source_post_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "community_ai_usage" (
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  PRIMARY KEY ("community_id", "day")
);
