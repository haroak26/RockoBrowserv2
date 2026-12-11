-- Deploy-time schema version gate.
--
-- The server no longer runs runtime DDL in production. Instead, boot reads the
-- newest version from this table and refuses to start when the database is
-- behind the build. Run `npm run db:migrate` before deploying the API.
--
-- Every future schema migration must insert its own version row and bump
-- EXPECTED_SCHEMA_VERSION in server/lib/schema-version.ts.
SET search_path TO public;

CREATE TABLE IF NOT EXISTS "schema_versions" (
  "version" integer PRIMARY KEY,
  "applied_at" timestamp NOT NULL DEFAULT now()
);

INSERT INTO "schema_versions" ("version") VALUES (101)
ON CONFLICT ("version") DO NOTHING;
