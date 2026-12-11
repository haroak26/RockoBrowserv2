CREATE TABLE IF NOT EXISTS "user_style_samples" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "source" text NOT NULL DEFAULT 'prompt',
  "signals" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "confidence" text,
  "prompt_hash" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "user_style_samples_user_idx"
  ON "user_style_samples" ("user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "user_style_samples_source_idx"
  ON "user_style_samples" ("user_id", "source");
