-- Rename workspaces -> projects and remove the legacy design-project surface.
--
-- Run this BEFORE deploying the renamed code / running `drizzle-kit push`:
-- push cannot infer table renames and would otherwise drop the old tables and
-- recreate empty ones (data loss). Idempotent so it is safe to re-run.
SET search_path TO public;

-- 1. Legacy design-project tables (branches references projects, drop it first).
--    The legacy projects table is recognized by its `is_archived` column; the
--    current projects table (renamed from workspaces) must never be dropped.
DROP TABLE IF EXISTS "branches" CASCADE;
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'is_archived') THEN
    DROP TABLE "projects" CASCADE;
  END IF;
END $$;

-- 2. workspaces -> projects
DO $$
BEGIN
  IF to_regclass('public.workspaces') IS NOT NULL
     AND to_regclass('public.projects') IS NULL THEN
    ALTER TABLE "workspaces" RENAME TO "projects";
  END IF;
  IF to_regclass('public.projects') IS NOT NULL THEN
    ALTER INDEX IF EXISTS "workspaces_pkey" RENAME TO "projects_pkey";
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspaces_slug_unique') THEN
      ALTER TABLE "projects" RENAME CONSTRAINT "workspaces_slug_unique" TO "projects_slug_unique";
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'workspaces_support_code_unique' AND relkind = 'i') THEN
      ALTER INDEX "workspaces_support_code_unique" RENAME TO "projects_support_code_unique";
    END IF;
  END IF;
END $$;

-- 3. workspace_members -> project_members
DO $$
BEGIN
  IF to_regclass('public.workspace_members') IS NOT NULL
     AND to_regclass('public.project_members') IS NULL THEN
    ALTER TABLE "workspace_members" RENAME TO "project_members";
  END IF;
  IF to_regclass('public.project_members') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'project_members' AND column_name = 'workspace_id') THEN
      ALTER TABLE "project_members" RENAME COLUMN "workspace_id" TO "project_id";
    END IF;
    ALTER INDEX IF EXISTS "workspace_members_pkey" RENAME TO "project_members_pkey";
    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'workspace_member_email_idx' AND relkind = 'i') THEN
      ALTER INDEX "workspace_member_email_idx" RENAME TO "project_member_email_idx";
    END IF;
  END IF;
END $$;

-- 4. users.last_workspace_id -> last_project_id
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'last_workspace_id') THEN
    ALTER TABLE "users" RENAME COLUMN "last_workspace_id" TO "last_project_id";
  END IF;
END $$;

-- 5. onboarding_sessions columns (and the step value that moved with them)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'onboarding_sessions' AND column_name = 'workspace_status') THEN
    ALTER TABLE "onboarding_sessions" RENAME COLUMN "workspace_status" TO "project_status";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'onboarding_sessions' AND column_name = 'workspace_id') THEN
    ALTER TABLE "onboarding_sessions" RENAME COLUMN "workspace_id" TO "project_id";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'onboarding_sessions' AND column_name = 'workspace_name') THEN
    ALTER TABLE "onboarding_sessions" RENAME COLUMN "workspace_name" TO "project_name";
  END IF;
END $$;
UPDATE "onboarding_sessions" SET "current_step" = 'project' WHERE "current_step" = 'workspace';

-- 6. waitlists.workspace_id -> project_id
DO $$
BEGIN
  IF to_regclass('public.waitlists') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'waitlists' AND column_name = 'workspace_id') THEN
      ALTER TABLE "waitlists" RENAME COLUMN "workspace_id" TO "project_id";
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'waitlists_workspace_idx' AND relkind = 'i') THEN
      ALTER INDEX "waitlists_workspace_idx" RENAME TO "waitlists_project_idx";
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'waitlists_workspace_id_workspaces_id_fk') THEN
      ALTER TABLE "waitlists" RENAME CONSTRAINT "waitlists_workspace_id_workspaces_id_fk" TO "waitlists_project_id_projects_id_fk";
    ELSIF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'waitlists_workspace_id_fkey') THEN
      ALTER TABLE "waitlists" RENAME CONSTRAINT "waitlists_workspace_id_fkey" TO "waitlists_project_id_fkey";
    END IF;
  END IF;
END $$;

-- 7. communities.workspace_id -> project_id
DO $$
BEGIN
  IF to_regclass('public.communities') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'communities' AND column_name = 'workspace_id') THEN
      ALTER TABLE "communities" RENAME COLUMN "workspace_id" TO "project_id";
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'communities_workspace_idx' AND relkind = 'i') THEN
      ALTER INDEX "communities_workspace_idx" RENAME TO "communities_project_idx";
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'communities_workspace_id_workspaces_id_fk') THEN
      ALTER TABLE "communities" RENAME CONSTRAINT "communities_workspace_id_workspaces_id_fk" TO "communities_project_id_projects_id_fk";
    END IF;
  END IF;
END $$;

-- 8. Legacy design-project usage counter.
ALTER TABLE "usage" DROP COLUMN IF EXISTS "projects_count";

-- 9. Drop tables left over from removed product surfaces (design tool, GitHub
--    code review, bots). Safe: no schema table references them.
DROP TABLE IF EXISTS "bot_exclusions" CASCADE;
DROP TABLE IF EXISTS "bot_settings" CASCADE;
DROP TABLE IF EXISTS "github_installations" CASCADE;
DROP TABLE IF EXISTS "pull_requests" CASCADE;
DROP TABLE IF EXISTS "repositories" CASCADE;
DROP TABLE IF EXISTS "repository_code_files" CASCADE;
DROP TABLE IF EXISTS "repository_codegraphs" CASCADE;
DROP TABLE IF EXISTS "repository_learnings" CASCADE;
DROP TABLE IF EXISTS "repository_rules" CASCADE;
DROP TABLE IF EXISTS "review_cache_entries" CASCADE;
DROP TABLE IF EXISTS "review_findings" CASCADE;
DROP TABLE IF EXISTS "review_runs" CASCADE;
DROP TABLE IF EXISTS "webhook_deliveries" CASCADE;

-- 10. Remove the project AI-credit ledger (feature removed end-to-end).
DROP TABLE IF EXISTS "credit_holds" CASCADE;
DROP TABLE IF EXISTS "credit_transactions" CASCADE;
DROP TABLE IF EXISTS "user_credits" CASCADE;
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    ALTER TABLE "projects" DROP COLUMN IF EXISTS "credit_budget";
  END IF;
END $$;
