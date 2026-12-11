-- One row per stretch of app runtime (services started → stopped).
-- The Usage panel sums these minutes to show how much of an app's included
-- runtime allowance has been consumed in the current month.

CREATE TABLE IF NOT EXISTS "code_app_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "app_id" uuid NOT NULL REFERENCES "code_apps"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "stopped_at" timestamp with time zone,
  "minutes" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "code_app_sessions_app_idx"
  ON "code_app_sessions" ("app_id", "started_at" DESC);

CREATE INDEX IF NOT EXISTS "code_app_sessions_user_idx"
  ON "code_app_sessions" ("user_id", "started_at" DESC);

INSERT INTO "schema_versions" ("version") VALUES (112)
ON CONFLICT ("version") DO NOTHING;
