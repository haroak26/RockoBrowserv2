-- Remove the code-review product surface: GitHub installations, repositories,
-- pull requests, review runs/findings/cache, webhook deliveries, and the Arc
-- memory tables. Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

DROP TABLE IF EXISTS "review_findings";
DROP TABLE IF EXISTS "review_runs";
DROP TABLE IF EXISTS "review_cache_entries";
DROP TABLE IF EXISTS "repository_code_files";
DROP TABLE IF EXISTS "repository_codegraphs";
DROP TABLE IF EXISTS "pull_requests";
DROP TABLE IF EXISTS "repository_rules";
DROP TABLE IF EXISTS "repository_learnings";
DROP TABLE IF EXISTS "bot_exclusions";
DROP TABLE IF EXISTS "bot_settings";
DROP TABLE IF EXISTS "repositories";
DROP TABLE IF EXISTS "webhook_deliveries";
DROP TABLE IF EXISTS "github_installations";

-- Onboarding no longer has a provider-connect step; park stale sessions on
-- the finalizing step.
UPDATE "onboarding_sessions"
SET "current_step" = 'finalizing', "updated_at" = now()
WHERE "current_step" = 'connect'
  AND "status" <> 'complete';
