-- Remote MCP server API keys. One rotating key per user.
CREATE TABLE IF NOT EXISTS "mcp_api_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "key_hash" text NOT NULL,
  "key_prefix" text NOT NULL,
  "encrypted_key" text NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "rotated_at" timestamp,
  "last_used_at" timestamp
);

CREATE UNIQUE INDEX IF NOT EXISTS "mcp_api_keys_user_idx" ON "mcp_api_keys" ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_api_keys_hash_idx" ON "mcp_api_keys" ("key_hash");
