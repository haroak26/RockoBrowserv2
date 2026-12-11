-- Give the durable file mirror a kind so directories (including empty ones)
-- can be stored alongside files. The mirror is the source of truth for the
-- file browser, so it has to represent the tree, not just its leaves.

ALTER TABLE "code_workspace_files"
  ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'file';

-- Every existing row is a file: the mirror only ever wrote file contents.
UPDATE "code_workspace_files" SET "kind" = 'file' WHERE "kind" IS NULL;

INSERT INTO "schema_versions" ("version") VALUES (113)
ON CONFLICT ("version") DO NOTHING;
