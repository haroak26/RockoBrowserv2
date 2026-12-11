ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "ui_preferences" jsonb NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO "schema_versions" ("version") VALUES (105)
ON CONFLICT ("version") DO NOTHING;
