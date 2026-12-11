-- OAuth authorization codes, tokens and pre-authorization grants for the
-- ChatGPT plugin / remote MCP connections.
CREATE TABLE IF NOT EXISTS "mcp_oauth_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code_hash" text NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "client_id" text NOT NULL,
  "redirect_uri" text NOT NULL,
  "scope" text NOT NULL DEFAULT '',
  "expires_at" timestamp NOT NULL,
  "used_at" timestamp,
  "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_codes_hash_idx" ON "mcp_oauth_codes" ("code_hash");
CREATE INDEX IF NOT EXISTS "mcp_oauth_codes_user_idx" ON "mcp_oauth_codes" ("user_id");

CREATE TABLE IF NOT EXISTS "mcp_oauth_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "client_id" text NOT NULL,
  "access_token_hash" text NOT NULL,
  "refresh_token_hash" text NOT NULL,
  "scope" text NOT NULL DEFAULT '',
  "access_expires_at" timestamp NOT NULL,
  "refresh_expires_at" timestamp NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "last_used_at" timestamp,
  "revoked_at" timestamp
);

CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_tokens_access_idx" ON "mcp_oauth_tokens" ("access_token_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_tokens_refresh_idx" ON "mcp_oauth_tokens" ("refresh_token_hash");
CREATE INDEX IF NOT EXISTS "mcp_oauth_tokens_user_idx" ON "mcp_oauth_tokens" ("user_id");

CREATE TABLE IF NOT EXISTS "mcp_oauth_grants" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "client_id" text NOT NULL,
  "allowed" boolean NOT NULL DEFAULT false,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_grants_user_client_idx" ON "mcp_oauth_grants" ("user_id", "client_id");
