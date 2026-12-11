CREATE TABLE IF NOT EXISTS "rocko_chats" (
  "id" text NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "pinned" boolean NOT NULL DEFAULT false,
  "data" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "rocko_chats_user_id_id_pk" PRIMARY KEY ("user_id", "id")
);

CREATE INDEX IF NOT EXISTS "rocko_chats_user_updated_idx"
  ON "rocko_chats" ("user_id", "updated_at" DESC);
