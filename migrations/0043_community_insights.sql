-- Changelog entries and roadmap items become real, community-scoped rows so
-- the published board renders the same data the owner edits.
CREATE TABLE IF NOT EXISTS "community_changelog_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "date" text NOT NULL,
  "tag" text DEFAULT 'New' NOT NULL,
  "title" text NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "points" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "published" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "community_changelog_community_idx"
  ON "community_changelog_entries" ("community_id", "date" DESC, "created_at" DESC);

CREATE TABLE IF NOT EXISTS "community_roadmap_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "tag" text DEFAULT 'General' NOT NULL,
  "stage" text DEFAULT 'planned' NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "community_roadmap_community_idx"
  ON "community_roadmap_items" ("community_id", "stage", "position");
