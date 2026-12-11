import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";
import { ensureAnnouncementSchema } from "../announcements/schema";
import { ensureMemberSchema } from "../member/schema";
import { ensureWaitlistSchema } from "../waitlist/schema";

/**
 * Idempotent runtime schema guard for communities.
 * `drizzle-kit push`/`migrate` also apply these (migrations/0038), but every
 * statement is IF NOT EXISTS so drifted environments still work — the same
 * guard pattern waitlists use.
 */
let ensured: Promise<void> | undefined;

export function ensureCommunitySchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    // Group-post likes can belong to a community member, so the subscriber
    // account table must exist before the foreign key is added below.
    await ensureMemberSchema();
    // Custom domains reference waitlists, so make sure that table exists.
    await ensureWaitlistSchema();
    // Published announcements render on both community and waitlist pages.
    await ensureAnnouncementSchema();
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "communities" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "name" text NOT NULL,
        "slug" text NOT NULL,
        "status" text DEFAULT 'published' NOT NULL,
        "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "published_at" timestamp,
        "launched_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "communities_project_idx" ON "communities" ("project_id")`);
    await db.execute(sql`DROP INDEX IF EXISTS "communities_project_slug_idx"`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "communities_slug_idx" ON "communities" ("slug")`);

    // One-time backfill: communities created before brand inheritance still
    // carry the built-in Rocko green. Adopt the workspace colour instead.
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "data_repairs" (
        "key" text PRIMARY KEY,
        "applied_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    const communityBrandRepair = await db.execute(
      sql`SELECT 1 FROM "data_repairs" WHERE "key" = 'community-brand-accent-v1' LIMIT 1`,
    );
    if (communityBrandRepair.rows.length === 0) {
      await db.execute(sql`
        UPDATE "communities" c
        SET "config" = jsonb_set(c."config", '{accent}', to_jsonb(p."brand_color"))
        FROM "projects" p
        WHERE c."project_id" = p."id"
          AND lower(c."config" ->> 'accent') = '#698f3f'
          AND lower(p."brand_color") <> '#698f3f'
      `);
      await db.execute(
        sql`INSERT INTO "data_repairs" ("key") VALUES ('community-brand-accent-v1') ON CONFLICT DO NOTHING`,
      );
    }
    await db.execute(sql`ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "slug_changes" jsonb DEFAULT '[]'::jsonb NOT NULL`);
    await db.execute(sql`ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "launched_at" timestamp`);
    // Existing communities keep admitting confirmed waitlist members. New
    // configs deliberately omit the flag until the owner opts in.
    await db.execute(sql`
      UPDATE "communities"
      SET "config" = jsonb_set("config", '{allowWaitlistJoin}', 'true'::jsonb, true)
      WHERE NOT ("config" ? 'allowWaitlistJoin')
    `);
    await db.execute(sql`ALTER TABLE "communities" ALTER COLUMN "status" SET DEFAULT 'published'`);

    // Member accounts belong to a community. The column is added by the
    // member guard before this table exists; wire its FK now that both do.
    await db.execute(sql`
      DO $$ BEGIN
        ALTER TABLE "member_accounts"
          ADD CONSTRAINT "member_accounts_community_id_fkey"
          FOREIGN KEY ("community_id") REFERENCES "communities"("id") ON DELETE CASCADE;
      EXCEPTION
        WHEN duplicate_object THEN NULL;
        WHEN undefined_table THEN NULL;
        WHEN undefined_column THEN NULL;
      END $$;
    `);

    // Waitlists feed a community. The column is added by ensureWaitlistSchema;
    // the FK is wired here (and only when both tables exist).
    await db.execute(sql`ALTER TABLE IF EXISTS "waitlists" ADD COLUMN IF NOT EXISTS "community_id" uuid`);
    await db.execute(sql`
      DO $$ BEGIN
        ALTER TABLE "waitlists"
          ADD CONSTRAINT "waitlists_community_id_fkey"
          FOREIGN KEY ("community_id") REFERENCES "communities"("id") ON DELETE SET NULL;
      EXCEPTION
        WHEN duplicate_object THEN NULL;
        WHEN undefined_table THEN NULL;
        WHEN undefined_column THEN NULL;
      END $$;
    `);

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "community_changelog_entries" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
        "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "date" text NOT NULL,
        "scheduled_at" timestamp,
        "tag" text DEFAULT 'New' NOT NULL,
        "title" text NOT NULL,
        "body" text DEFAULT '' NOT NULL,
        "points" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "published" boolean DEFAULT true NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`ALTER TABLE "community_changelog_entries" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_changelog_community_idx" ON "community_changelog_entries" ("community_id", "date" DESC, "created_at" DESC)`);

    await db.execute(sql`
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
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_roadmap_community_idx" ON "community_roadmap_items" ("community_id", "stage", "position")`);

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "community_posts" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
        "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "author_name" text NOT NULL,
        "title" text NOT NULL,
        "body" text DEFAULT '' NOT NULL,
        "tag" text DEFAULT 'Feedback' NOT NULL,
        "status" text DEFAULT 'pending' NOT NULL,
        "votes" integer DEFAULT 0 NOT NULL,
        "scheduled_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_posts_community_idx" ON "community_posts" ("community_id", "created_at" DESC)`);
    // Feed posts are written by community members, not just the owner, so the
    // author can be a subscriber and can opt out of being named.
    await db.execute(sql`ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "member_id" uuid REFERENCES "member_accounts"("id") ON DELETE SET NULL`);
    await db.execute(sql`ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "author_avatar_url" text`);
    await db.execute(sql`ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "anonymous" boolean NOT NULL DEFAULT false`);
    await db.execute(sql`ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false`);
    await db.execute(sql`ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp`);
    await db.execute(
      sql`ALTER TABLE "community_posts" ADD COLUMN IF NOT EXISTS "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "community_post_likes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "post_id" uuid NOT NULL REFERENCES "community_posts"("id") ON DELETE CASCADE,
        "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
        "member_id" uuid REFERENCES "member_accounts"("id") ON DELETE CASCADE,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "community_post_likes_post_user_idx" ON "community_post_likes" ("post_id", "user_id")`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "community_post_likes_post_member_idx" ON "community_post_likes" ("post_id", "member_id")`);

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "community_post_comments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "post_id" uuid NOT NULL REFERENCES "community_posts"("id") ON DELETE CASCADE,
        "parent_id" uuid,
        "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "member_id" uuid REFERENCES "member_accounts"("id") ON DELETE SET NULL,
        "author_name" text NOT NULL,
        "author_avatar_url" text,
        "anonymous" boolean DEFAULT false NOT NULL,
        "body" text DEFAULT '' NOT NULL,
        "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_post_comments_post_idx" ON "community_post_comments" ("post_id", "created_at" ASC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_post_comments_parent_idx" ON "community_post_comments" ("parent_id")`);
    await db.execute(
      sql`
        DO $$ BEGIN
          ALTER TABLE "community_post_comments"
            ADD CONSTRAINT "community_post_comments_parent_id_community_post_comments_id"
            FOREIGN KEY ("parent_id") REFERENCES "community_post_comments"("id") ON DELETE CASCADE;
        EXCEPTION
          WHEN duplicate_object THEN NULL;
          WHEN undefined_table THEN NULL;
        END $$;
      `,
    );

    // Feedback items derived from feed posts by the auto-classifier, plus the
    // owner's own manual items. Every item is feedback; `kind` is the chip.
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "community_feedback_items" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
        "source_post_id" uuid REFERENCES "community_posts"("id") ON DELETE SET NULL,
        "kind" text DEFAULT 'feedback' NOT NULL,
        "title" text DEFAULT '' NOT NULL,
        "body" text DEFAULT '' NOT NULL,
        "author_name" text DEFAULT '' NOT NULL,
        "status" text DEFAULT 'pending' NOT NULL,
        "votes" integer DEFAULT 0 NOT NULL,
        "origin" text DEFAULT 'manual' NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_feedback_community_idx" ON "community_feedback_items" ("community_id", "created_at" DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "community_feedback_source_idx" ON "community_feedback_items" ("source_post_id")`);
    // Feedback triage starts at "pending" (was "new"), with "in_review" after it.
    await db.execute(sql`UPDATE "community_posts" SET "status" = 'pending' WHERE "status" = 'new'`);
    await db.execute(sql`UPDATE "community_feedback_items" SET "status" = 'pending' WHERE "status" = 'new'`);
    await db.execute(sql`ALTER TABLE "community_posts" ALTER COLUMN "status" SET DEFAULT 'pending'`);
    await db.execute(sql`ALTER TABLE "community_feedback_items" ALTER COLUMN "status" SET DEFAULT 'pending'`);
    // Communities have no draft state: legacy rows left in 'draft' by the
    // pre-auto-publish builds would 404 at /c/:slug forever. Heal them here so
    // drifted environments match the product promise.
    await db.execute(sql`
      UPDATE "communities"
      SET "status" = 'published',
          "published_at" = COALESCE("published_at", "updated_at", now()),
          "updated_at" = now()
      WHERE "status" <> 'published'
    `);
    // One auto item per (post, kind), so a retried classification never doubles up.
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "community_feedback_source_kind_idx" ON "community_feedback_items" ("source_post_id", "kind") WHERE "source_post_id" IS NOT NULL`);

    // Daily AI classification counter, used for the soft/hard usage caps.
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "community_ai_usage" (
        "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
        "day" date NOT NULL,
        "count" integer DEFAULT 0 NOT NULL,
        PRIMARY KEY ("community_id", "day")
      )
    `);

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "custom_domains" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "waitlist_id" uuid REFERENCES "waitlists"("id") ON DELETE CASCADE,
        "community_id" uuid REFERENCES "communities"("id") ON DELETE CASCADE,
        "hostname" text NOT NULL,
        "status" text DEFAULT 'pending' NOT NULL,
        "cname_target" text,
        "verification_name" text,
        "verification_value" text,
        "error_message" text,
        "last_checked_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "custom_domains_hostname_idx" ON "custom_domains" ("hostname")`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "custom_domains_project_idx" ON "custom_domains" ("project_id")`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "custom_domains_waitlist_idx" ON "custom_domains" ("waitlist_id")`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "custom_domains_community_idx" ON "custom_domains" ("community_id")`);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
