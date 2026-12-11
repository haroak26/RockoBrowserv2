ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "tracking_token" text;
ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "opened_at" timestamp;
ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "clicked_at" timestamp;

CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_tracking_idx" ON "broadcast_recipients" ("tracking_token");
