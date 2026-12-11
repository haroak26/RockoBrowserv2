-- Boards v1: flat boards, board-scoped stacks, members, join rules and
-- threads. See docs/boards-design.md.
--
-- Existing communities become the workspace Main board. Existing feedback
-- topics become board stacks, feedback items become threads, and approved
-- members become active Main board members.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS "boards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "icon" text,
  "color" text,
  "visibility" text NOT NULL DEFAULT 'public',
  "posting" text NOT NULL DEFAULT 'members',
  "join_policy" text NOT NULL DEFAULT 'open',
  "status" text NOT NULL DEFAULT 'draft',
  "is_default" boolean NOT NULL DEFAULT false,
  "last_activity_at" timestamptz,
  "features" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "boards_project_slug_idx" ON "boards" ("project_id", "slug");
CREATE INDEX IF NOT EXISTS "boards_project_status_idx" ON "boards" ("project_id", "status", "created_at" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "boards_project_default_idx" ON "boards" ("project_id") WHERE "is_default";

ALTER TABLE "boards" DROP CONSTRAINT IF EXISTS "boards_visibility_check";
ALTER TABLE "boards" ADD CONSTRAINT "boards_visibility_check" CHECK ("visibility" IN ('public', 'private'));
ALTER TABLE "boards" DROP CONSTRAINT IF EXISTS "boards_posting_check";
ALTER TABLE "boards" ADD CONSTRAINT "boards_posting_check" CHECK ("posting" IN ('team', 'members'));
ALTER TABLE "boards" DROP CONSTRAINT IF EXISTS "boards_status_check";
ALTER TABLE "boards" ADD CONSTRAINT "boards_status_check" CHECK ("status" IN ('draft', 'active', 'quiet', 'archived'));
ALTER TABLE "boards" DROP CONSTRAINT IF EXISTS "boards_join_policy_check";
ALTER TABLE "boards" ADD CONSTRAINT "boards_join_policy_check" CHECK (
  ("visibility" = 'public' AND "join_policy" IN ('open', 'request'))
  OR ("visibility" = 'private' AND "join_policy" IN ('request', 'invite'))
);

CREATE TABLE IF NOT EXISTS "board_stacks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "color" text,
  "description" text NOT NULL DEFAULT '',
  "position" integer NOT NULL DEFAULT 0,
  "is_default" boolean NOT NULL DEFAULT false,
  "archived_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "board_stacks_board_slug_idx" ON "board_stacks" ("board_id", "slug");
CREATE UNIQUE INDEX IF NOT EXISTS "board_stacks_board_id_id_idx" ON "board_stacks" ("board_id", "id");
CREATE INDEX IF NOT EXISTS "board_stacks_board_position_idx" ON "board_stacks" ("board_id", "position");

CREATE TABLE IF NOT EXISTS "board_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE CASCADE,
  "workspace_member_id" uuid NOT NULL REFERENCES "workspace_members"("id") ON DELETE CASCADE,
  "role" text NOT NULL DEFAULT 'member',
  "status" text NOT NULL DEFAULT 'active',
  "source" text NOT NULL DEFAULT 'import',
  "invite_token" text,
  "invite_expires_at" timestamptz,
  "requested_at" timestamptz,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamptz,
  "invited_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "joined_at" timestamptz,
  "removed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "board_members_board_member_idx" ON "board_members" ("board_id", "workspace_member_id");
CREATE INDEX IF NOT EXISTS "board_members_member_status_idx" ON "board_members" ("workspace_member_id", "status");
CREATE INDEX IF NOT EXISTS "board_members_board_status_idx" ON "board_members" ("board_id", "status");

ALTER TABLE "board_members" DROP CONSTRAINT IF EXISTS "board_members_role_check";
ALTER TABLE "board_members" ADD CONSTRAINT "board_members_role_check" CHECK ("role" IN ('member', 'moderator'));
ALTER TABLE "board_members" DROP CONSTRAINT IF EXISTS "board_members_status_check";
ALTER TABLE "board_members" ADD CONSTRAINT "board_members_status_check" CHECK (
  "status" IN ('invited', 'requested', 'active', 'left', 'removed', 'declined', 'blocked')
);

CREATE TABLE IF NOT EXISTS "board_join_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE CASCADE,
  "source" text NOT NULL,
  "waitlist_id" uuid REFERENCES "waitlists"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "board_join_rules_board_idx" ON "board_join_rules" ("board_id");
CREATE UNIQUE INDEX IF NOT EXISTS "board_join_rules_board_source_waitlist_idx"
  ON "board_join_rules" ("board_id", "source", "waitlist_id") NULLS NOT DISTINCT;

ALTER TABLE "board_join_rules" DROP CONSTRAINT IF EXISTS "board_join_rules_source_check";
ALTER TABLE "board_join_rules" ADD CONSTRAINT "board_join_rules_source_check" CHECK (
  ("source" = 'all_members' AND "waitlist_id" IS NULL)
  OR ("source" = 'waitlist' AND "waitlist_id" IS NOT NULL)
);

ALTER TABLE "feedback_items" ADD COLUMN IF NOT EXISTS "board_id" uuid REFERENCES "boards"("id") ON DELETE CASCADE;
ALTER TABLE "feedback_items" ADD COLUMN IF NOT EXISTS "stack_id" uuid REFERENCES "board_stacks"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "feedback_items_board_status_created_idx" ON "feedback_items" ("board_id", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "feedback_items_stack_idx" ON "feedback_items" ("stack_id");

-- A thread's stack must belong to the same board.
DO $$ BEGIN
  ALTER TABLE "feedback_items"
    ADD CONSTRAINT "feedback_items_board_stack_fkey"
    FOREIGN KEY ("board_id", "stack_id") REFERENCES "board_stacks"("board_id", "id") ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- ── Backfill: communities → Main boards ──────────────────────────────────

INSERT INTO "boards" (
  "project_id", "created_by", "name", "slug", "description", "visibility", "posting",
  "join_policy", "status", "is_default", "last_activity_at", "config", "created_at", "updated_at"
)
SELECT
  c."project_id",
  c."created_by",
  COALESCE(NULLIF(p."name", ''), c."name") || '''s Board',
  c."slug",
  COALESCE(NULLIF(c."config"->>'tagline', ''), ''),
  CASE WHEN c."config"->>'visibility' = 'public' THEN 'public' ELSE 'private' END,
  CASE WHEN COALESCE((c."config"->>'membersCanPost')::boolean, false) THEN 'members' ELSE 'team' END,
  CASE
    WHEN c."config"->>'visibility' = 'public' THEN 'open'
    ELSE 'invite'
  END,
  CASE WHEN c."launched_at" IS NOT NULL THEN 'active' ELSE 'draft' END,
  true,
  (SELECT max(fi."created_at") FROM "feedback_items" fi WHERE fi."workspace_id" = c."project_id"),
  c."config",
  c."created_at",
  c."updated_at"
FROM "communities" c
JOIN "projects" p ON p."id" = c."project_id"
ON CONFLICT ("project_id", "slug") DO NOTHING;

-- Main boards for workspaces that have no community row yet.
INSERT INTO "boards" (
  "project_id", "name", "slug", "description", "visibility", "posting",
  "join_policy", "status", "is_default", "config"
)
SELECT
  p."id",
  p."name" || '''s Board',
  'main',
  '',
  'public',
  'members',
  'open',
  'draft',
  true,
  '{}'::jsonb
FROM "projects" p
WHERE NOT EXISTS (SELECT 1 FROM "boards" b WHERE b."project_id" = p."id" AND b."is_default")
ON CONFLICT ("project_id", "slug") DO NOTHING;

-- ── Backfill: feedback topics → board stacks ─────────────────────────────

INSERT INTO "board_stacks" ("id", "board_id", "name", "slug", "color", "position", "is_default", "created_at", "updated_at")
SELECT
  ft."id",
  b."id",
  ft."name",
  ft."slug",
  ft."color",
  ft."position",
  false,
  ft."created_at",
  ft."updated_at"
FROM "feedback_topics" ft
JOIN "boards" b ON b."project_id" = ft."workspace_id" AND b."is_default"
ON CONFLICT ("board_id", "slug") DO NOTHING;

-- Community config tags that were never materialised as feedback topics.
INSERT INTO "board_stacks" ("board_id", "name", "slug", "color", "position", "is_default")
SELECT
  b."id",
  tag."value",
  COALESCE(NULLIF(regexp_replace(regexp_replace(lower(btrim(tag."value")), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g'), ''), 'stack'),
  COALESCE(b."config"->'tagColors'->>tag."value", NULL),
  (tag."ordinality" - 1)::int,
  false
FROM "boards" b
CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(b."config"->'tags', '[]'::jsonb))
  WITH ORDINALITY AS tag("value", "ordinality")
WHERE b."is_default" AND btrim(tag."value") <> ''
ON CONFLICT ("board_id", "slug") DO NOTHING;

-- Every board keeps at least one stack, and exactly one default stack.
INSERT INTO "board_stacks" ("board_id", "name", "slug", "position", "is_default")
SELECT b."id", 'General', 'general', 0, true
FROM "boards" b
WHERE NOT EXISTS (SELECT 1 FROM "board_stacks" bs WHERE bs."board_id" = b."id")
ON CONFLICT ("board_id", "slug") DO NOTHING;

WITH ranked AS (
  SELECT "id", "board_id",
    row_number() OVER (PARTITION BY "board_id" ORDER BY "position", "created_at") AS rn
  FROM "board_stacks"
)
UPDATE "board_stacks" bs
SET "is_default" = (ranked.rn = 1)
FROM ranked
WHERE bs."id" = ranked."id"
  AND NOT EXISTS (
    SELECT 1 FROM "board_stacks" d WHERE d."board_id" = bs."board_id" AND d."is_default"
  );

-- Ensure a default stack exists even when another stack was already default.
UPDATE "board_stacks" bs
SET "is_default" = true
FROM (
  SELECT DISTINCT ON ("board_id") "id"
  FROM "board_stacks"
  WHERE "is_default" = false
  ORDER BY "board_id", "position", "created_at"
) pick
WHERE bs."id" = pick."id"
  AND NOT EXISTS (
    SELECT 1 FROM "board_stacks" d WHERE d."board_id" = bs."board_id" AND d."is_default"
  );

-- ── Backfill: feedback items → threads on Main ──────────────────────────

UPDATE "feedback_items" fi
SET "board_id" = b."id"
FROM "boards" b
WHERE b."project_id" = fi."workspace_id"
  AND b."is_default"
  AND fi."board_id" IS NULL;

UPDATE "feedback_items" fi
SET "stack_id" = bs."id"
FROM "board_stacks" bs
WHERE bs."board_id" = fi."board_id"
  AND fi."stack_id" IS NULL
  AND fi."topic_id" = bs."id";

UPDATE "feedback_items" fi
SET "stack_id" = d."id"
FROM "board_stacks" d
WHERE d."board_id" = fi."board_id"
  AND d."is_default"
  AND fi."stack_id" IS NULL;

UPDATE "boards" b
SET "last_activity_at" = latest."created_at"
FROM (
  SELECT "board_id", max("created_at") AS "created_at"
  FROM "feedback_items"
  WHERE "board_id" IS NOT NULL
  GROUP BY "board_id"
) latest
WHERE latest."board_id" = b."id";

-- ── Backfill: members and join rules ─────────────────────────────────────

INSERT INTO "board_join_rules" ("board_id", "source", "created_by")
SELECT b."id", 'all_members', b."created_by"
FROM "boards" b
WHERE b."is_default"
ON CONFLICT DO NOTHING;

INSERT INTO "board_join_rules" ("board_id", "source", "waitlist_id", "created_by")
SELECT b."id", 'waitlist', w."id", b."created_by"
FROM "waitlists" w
JOIN "boards" b ON b."project_id" = w."project_id" AND b."is_default"
WHERE w."community_id" IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO "board_members" ("board_id", "workspace_member_id", "role", "status", "source", "joined_at")
SELECT DISTINCT
  b."id",
  wm."id",
  'member',
  'active',
  'import',
  COALESCE(ws."community_joined_at", ws."confirmed_at", ws."created_at")
FROM "members" ws
JOIN "waitlists" w ON w."id" = ws."waitlist_id"
JOIN "workspace_members" wm ON wm."workspace_id" = w."project_id" AND wm."email" = lower(btrim(ws."email"))
JOIN "boards" b ON b."project_id" = w."project_id" AND b."is_default"
WHERE ws."community_status" = 'approved'
  AND ws."unsubscribed_at" IS NULL
ON CONFLICT ("board_id", "workspace_member_id") DO NOTHING;

INSERT INTO "board_members" ("board_id", "workspace_member_id", "role", "status", "source", "joined_at")
SELECT DISTINCT
  b."id",
  COALESCE(a."workspace_member_id", wm."id"),
  'member',
  'active',
  'import',
  COALESCE(a."last_login_at", a."created_at")
FROM "member_accounts" a
JOIN "communities" c ON c."id" = a."community_id"
JOIN "boards" b ON b."project_id" = c."project_id" AND b."is_default"
LEFT JOIN "workspace_members" wm ON wm."workspace_id" = c."project_id" AND wm."email" = lower(btrim(a."email"))
WHERE COALESCE(a."workspace_member_id", wm."id") IS NOT NULL
ON CONFLICT ("board_id", "workspace_member_id") DO NOTHING;
