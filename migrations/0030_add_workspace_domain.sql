-- Optional company domain for a workspace. Onboarding collects it after the
-- workspace name and uses it to derive a default workspace avatar (favicon,
-- falling back to an initials tile). Idempotent so it is safe to re-run.

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS domain text;
