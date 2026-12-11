-- Per-project overrides for the public email templates (subject + full HTML).
ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "email_templates" jsonb NOT NULL DEFAULT '{}'::jsonb;
