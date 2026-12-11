import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Repairs drifted environments that carry an older, partially compatible
 * core schema. Rocko needs the account, onboarding and project columns used
 * by the app, even though chats themselves live in `rocko_chats`.
 */
let ensured: Promise<void> | undefined;

export function ensureRockoCoreSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(
      sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_project_id" text`,
    );

    await db.execute(
      sql`ALTER TABLE "onboarding_sessions" ADD COLUMN IF NOT EXISTS "project_status" text NOT NULL DEFAULT 'not_started'`,
    );
    await db.execute(
      sql`ALTER TABLE "onboarding_sessions" ADD COLUMN IF NOT EXISTS "project_id" uuid`,
    );
    await db.execute(
      sql`ALTER TABLE "onboarding_sessions" ADD COLUMN IF NOT EXISTS "project_name" text`,
    );

    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "logo_url" text`);
    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "domain" text`);
    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "slug" text`);
    await db.execute(sql`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "support_code" text`);

    await db.execute(sql`
      UPDATE "projects"
      SET "slug" = trim(both '-' from lower(regexp_replace(
        coalesce(nullif("name", ''), 'workspace') || '-' || left("id"::text, 8),
        '[^a-z0-9]+', '-', 'g'
      )))
      WHERE "slug" IS NULL
    `);
    await db.execute(sql`
      UPDATE "projects"
      SET "support_code" = upper(substr(md5("id"::text), 1, 4) || '-' || substr(md5("id"::text), 5, 4))
      WHERE "support_code" IS NULL
    `);

    await db.execute(sql`ALTER TABLE "projects" ALTER COLUMN "slug" SET NOT NULL`);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "projects_slug_unique" ON "projects" ("slug")`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "projects_support_code_unique" ON "projects" ("support_code")`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "project_members" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "project_id" uuid NOT NULL,
        "user_id" uuid,
        "email" text NOT NULL,
        "role" text NOT NULL DEFAULT 'editor',
        "invite_token" text,
        "invite_expiry" timestamp,
        "status" text NOT NULL DEFAULT 'pending',
        "display_name" text,
        "avatar_url" text,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "project_member_email_idx" ON "project_members" ("project_id", "email")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "project_members_user_status_idx" ON "project_members" ("user_id", "status")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "project_members_lower_email_idx" ON "project_members" (lower("email"))`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
