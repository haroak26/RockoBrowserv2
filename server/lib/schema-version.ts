import { sql } from "drizzle-orm";
import { db } from "../db";

/**
 * The database schema version this build expects. Every migration that changes
 * the schema must also write a matching `schema_versions` row (see
 * `migrations/0101_schema_versions.sql`) and bump this number.
 *
 * 114 removes the app builder tables so the Git-repository workspace is the
 * only editor (migration 0120).
 * Run `npm run db:migrate` before deploying this build.
 */
export const EXPECTED_SCHEMA_VERSION = 114;

/**
 * Runtime schema guards exist for local development and tests. Production must
 * apply `migrations/` at deploy time and must not run app-table DDL while
 * serving traffic. The one exception is `schema_versions` below: platforms
 * that sync schema from a development database do not copy its version rows,
 * so the gate verifies the real shape and records the row once.
 */
export function runtimeSchemaGuardsEnabled(): boolean {
  if (process.env.ALLOW_RUNTIME_SCHEMA_GUARDS === "1") return true;
  // The test runner may inherit NODE_ENV=production from the deploy shell.
  // Guards are the test database's schema source, so keep them on there.
  if (process.env.NODE_TEST_CONTEXT) return true;
  return process.env.NODE_ENV !== "production";
}

let cachedVersion: { value: number | null; at: number } | null = null;
const CACHE_MS = 60_000;

/** Reads the newest applied schema version, or null when it cannot be read. */
export async function readSchemaVersion(): Promise<number | null> {
  try {
    const result = await db.execute<{ version: number | null }>(
      sql`SELECT max("version")::int AS "version" FROM "schema_versions"`,
    );
    return result.rows[0]?.version ?? null;
  } catch {
    // Missing table, missing column, or a transient connection failure all
    // mean the same thing to the caller: the deploy is not ready.
    return null;
  }
}

/** Cached schema version for health checks and diagnostics. */
export async function getSchemaVersion(options?: { fresh?: boolean }): Promise<number | null> {
  const now = Date.now();
  if (!options?.fresh && cachedVersion && now - cachedVersion.at < CACHE_MS) {
    return cachedVersion.value;
  }
  const value = await readSchemaVersion();
  cachedVersion = { value, at: now };
  return value;
}

/**
 * Structural sentinels for the newest migrations. Replit's managed publishing
 * diffs the dev and production schemas, so the tables/columns arrive with a
 * deploy but the `schema_versions` rows never do (they are data, not schema).
 * When the real shape already matches this build, stamping the version row is
 * safe and keeps the publish from crash-looping on a bookkeeping gap.
 */
async function schemaMatchesExpectedBuild(): Promise<boolean> {
  try {
    const result = await db.execute<{
      workspaces: boolean;
      files: boolean;
      chats: boolean;
      file_kinds: boolean;
      single_editor: boolean;
    }>(sql`
      SELECT
        to_regclass('public.code_workspaces') IS NOT NULL AS workspaces,
        to_regclass('public.code_workspace_files') IS NOT NULL AS files,
        to_regclass('public.rocko_chats') IS NOT NULL AS chats,
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'code_workspace_files'
            AND column_name = 'kind'
        ) AS file_kinds,
        NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'code_workspaces'
            AND column_name = 'kind'
        ) AS single_editor
    `);
    const row = result.rows[0];
    return Boolean(
      row?.workspaces &&
        row.files &&
        row.chats &&
        row.file_kinds &&
        row.single_editor,
    );
  } catch {
    return false;
  }
}

/** Records the expected version once the schema shape has been verified. */
async function stampExpectedVersion(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "schema_versions" (
      "version" integer PRIMARY KEY,
      "applied_at" timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    INSERT INTO "schema_versions" ("version") VALUES (${EXPECTED_SCHEMA_VERSION})
    ON CONFLICT ("version") DO NOTHING
  `);
}

/**
 * Fails fast when the database is behind the build. Called once at production
 * boot; a crash loop is preferable to serving queries against a drifted schema.
 */
export async function assertSchemaCurrent(): Promise<void> {
  let version = await readSchemaVersion();
  if (version === null || version < EXPECTED_SCHEMA_VERSION) {
    if (await schemaMatchesExpectedBuild()) {
      const previous = version;
      await stampExpectedVersion();
      version = await readSchemaVersion();
      console.warn(
        `[schema] Schema shape matches this build but schema_versions was empty (was ${previous ?? "unreadable"}); stamped version ${EXPECTED_SCHEMA_VERSION}.`,
      );
    }
  }
  if (version === null) {
    throw new Error(
      `[schema] Cannot read schema_versions. Run \`npm run db:migrate\` before starting the server (expected version ${EXPECTED_SCHEMA_VERSION}).`,
    );
  }
  if (version < EXPECTED_SCHEMA_VERSION) {
    throw new Error(
      `[schema] Database schema is at version ${version}; this build requires ${EXPECTED_SCHEMA_VERSION}. Run \`npm run db:migrate\` before starting the server.`,
    );
  }
  if (version > EXPECTED_SCHEMA_VERSION) {
    // A newer database is usually a rollback deploy. Warn instead of crashing
    // so operators can roll back the app without taking the whole service down.
    console.warn(
      `[schema] Database schema version ${version} is newer than this build (${EXPECTED_SCHEMA_VERSION}); continuing.`,
    );
  }
}
