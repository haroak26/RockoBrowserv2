-- PKCE support for MCP OAuth public clients (ChatGPT client metadata documents).
SET search_path TO public;

ALTER TABLE "mcp_oauth_codes"
  ADD COLUMN IF NOT EXISTS "code_challenge" text,
  ADD COLUMN IF NOT EXISTS "code_challenge_method" text;
