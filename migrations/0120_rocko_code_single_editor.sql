-- Rocko Code now has a single editor: the Git-repository workspace. The
-- staged app builder (code_apps and its satellites) is removed, along with
-- the `kind` / `app_id` columns that distinguished a builder workspace from a
-- repository workspace.
--
-- Repository workspaces are the only kind left, so `code_workspaces.kind` is
-- dropped. Any leftover builder workspace is removed with its app row.

DELETE FROM "code_app_sessions";
DELETE FROM "code_app_snapshots";
DELETE FROM "code_app_checkpoints";
DELETE FROM "code_app_builds";
DELETE FROM "code_app_secrets";

DELETE FROM "code_workspaces"
WHERE "kind" = 'app';

DROP TABLE IF EXISTS "code_app_sessions";
DROP TABLE IF EXISTS "code_app_snapshots";
DROP TABLE IF EXISTS "code_app_checkpoints";
DROP TABLE IF EXISTS "code_app_builds";
DROP TABLE IF EXISTS "code_app_secrets";
DROP TABLE IF EXISTS "code_apps";

DROP INDEX IF EXISTS "code_workspaces_app_idx";

ALTER TABLE "code_workspaces"
  DROP COLUMN IF EXISTS "app_id",
  DROP COLUMN IF EXISTS "kind";

INSERT INTO "schema_versions" ("version") VALUES (114)
ON CONFLICT ("version") DO NOTHING;
