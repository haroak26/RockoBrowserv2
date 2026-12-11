-- Object storage moved from a Postgres bytea table to Neon Object Storage
-- (S3-compatible, see server/blob-storage.ts). The interim `objects` table
-- created by migration 0025 is no longer used.
--
-- Neon roles default to an empty search_path, so qualify the schema explicitly.
SET search_path TO public;

DROP TABLE IF EXISTS "objects";
