-- Shared rate-limit counters so limits survive deploys and work across
-- multiple API instances. The keys hold no user identifiers, only the
-- limiter prefix plus the client key hash.
SET search_path TO public;

CREATE TABLE IF NOT EXISTS "rate_limit_hits" (
  "key" text PRIMARY KEY,
  "total_hits" integer NOT NULL DEFAULT 0,
  "reset_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "rate_limit_hits_reset_idx"
  ON "rate_limit_hits" ("reset_at");

INSERT INTO "schema_versions" ("version") VALUES (103)
ON CONFLICT ("version") DO NOTHING;
