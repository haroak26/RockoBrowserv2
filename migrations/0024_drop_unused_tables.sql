-- Drop tables that are no longer part of the application schema.
--
-- The project syncs schema with `drizzle-kit push` (see scripts/post-merge.sh),
-- which drops these automatically. This migration is kept in sync for anyone
-- running `drizzle-kit migrate` against a fresh database.
--
-- Neon roles default to an empty search_path, so qualify the schema explicitly.
SET search_path TO public;

-- Design-tool era tables (pre-review product).
DROP TABLE IF EXISTS "project_members" CASCADE;
DROP TABLE IF EXISTS "design_files" CASCADE;
DROP TABLE IF EXISTS "design_versions" CASCADE;
DROP TABLE IF EXISTS "canvases" CASCADE;
DROP TABLE IF EXISTS "layers" CASCADE;
DROP TABLE IF EXISTS "component_sets" CASCADE;
DROP TABLE IF EXISTS "components" CASCADE;
DROP TABLE IF EXISTS "assets" CASCADE;
DROP TABLE IF EXISTS "design_tokens" CASCADE;
DROP TABLE IF EXISTS "comments" CASCADE;
DROP TABLE IF EXISTS "comment_replies" CASCADE;
DROP TABLE IF EXISTS "design_shares" CASCADE;
DROP TABLE IF EXISTS "export_presets" CASCADE;
DROP TABLE IF EXISTS "notifications" CASCADE;
DROP TABLE IF EXISTS "activity_logs" CASCADE;
DROP TABLE IF EXISTS "plugins" CASCADE;
DROP TABLE IF EXISTS "plugin_installations" CASCADE;

-- Legacy tables from earlier iterations. These only exist in databases built
-- from the historical migrations and were never declared in shared/schema.ts.
DROP TABLE IF EXISTS "agent_documents" CASCADE;
DROP TABLE IF EXISTS "agent_files" CASCADE;
DROP TABLE IF EXISTS "agent_runs" CASCADE;
DROP TABLE IF EXISTS "agent_component_registry" CASCADE;
DROP TABLE IF EXISTS "agent_project_state" CASCADE;
DROP TABLE IF EXISTS "design_patterns" CASCADE;
DROP TABLE IF EXISTS "code_nodes" CASCADE;
DROP TABLE IF EXISTS "code_edges" CASCADE;
DROP TABLE IF EXISTS "findings" CASCADE;
DROP TABLE IF EXISTS "review_rules" CASCADE;
DROP TABLE IF EXISTS "review_learnings" CASCADE;
DROP TABLE IF EXISTS "repository_file_trees" CASCADE;
DROP TABLE IF EXISTS "github_accounts" CASCADE;
DROP TABLE IF EXISTS "github_app_config" CASCADE;
