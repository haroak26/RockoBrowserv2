-- Object storage moves from Vercel Blob to Neon Postgres.
--
-- Uploaded avatars, workspace logos and other small binaries live in the
-- `objects` table as bytea and are served by GET /api/objects/<pathname>.
--
-- The project syncs schema with `drizzle-kit push` (see
-- scripts/post-merge.sh); this migration is kept in sync for anyone running
-- `drizzle-kit migrate` against a fresh database.
--
-- Neon roles default to an empty search_path, so qualify the schema explicitly.
SET search_path TO public;

CREATE TABLE IF NOT EXISTS "objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pathname" text NOT NULL,
	"content_type" text DEFAULT 'application/octet-stream' NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "objects_pathname_unique" UNIQUE("pathname")
);
