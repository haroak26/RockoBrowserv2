import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";

/**
 * Idempotent runtime guard for the MCP API key table. Mirrors the other schema
 * guards so environments that have not run the latest migration still issue
 * keys instead of erroring.
 */
let ensured: Promise<void> | undefined;

export function ensureMcpSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "mcp_api_keys" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "key_hash" text NOT NULL,
        "key_prefix" text NOT NULL,
        "encrypted_key" text NOT NULL,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "rotated_at" timestamp,
        "last_used_at" timestamp
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "mcp_api_keys_user_idx" ON "mcp_api_keys" ("user_id")`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "mcp_api_keys_hash_idx" ON "mcp_api_keys" ("key_hash")`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "mcp_oauth_codes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "code_hash" text NOT NULL,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "client_id" text NOT NULL,
        "redirect_uri" text NOT NULL,
        "scope" text NOT NULL DEFAULT '',
        "code_challenge" text,
        "code_challenge_method" text,
        "expires_at" timestamp NOT NULL,
        "used_at" timestamp,
        "created_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_codes_hash_idx" ON "mcp_oauth_codes" ("code_hash")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "mcp_oauth_codes_user_idx" ON "mcp_oauth_codes" ("user_id")`,
    );
    await db.execute(
      sql`ALTER TABLE "mcp_oauth_codes" ADD COLUMN IF NOT EXISTS "code_challenge" text`,
    );
    await db.execute(
      sql`ALTER TABLE "mcp_oauth_codes" ADD COLUMN IF NOT EXISTS "code_challenge_method" text`,
    );

    await db.execute(sql`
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
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_tokens_access_idx" ON "mcp_oauth_tokens" ("access_token_hash")`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_tokens_refresh_idx" ON "mcp_oauth_tokens" ("refresh_token_hash")`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "mcp_oauth_tokens_user_idx" ON "mcp_oauth_tokens" ("user_id")`,
    );

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "mcp_oauth_grants" (
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "client_id" text NOT NULL,
        "allowed" boolean NOT NULL DEFAULT false,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "mcp_oauth_grants_user_client_idx" ON "mcp_oauth_grants" ("user_id", "client_id")`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}
