-- Per-community sign-in preferences for portal accounts. Auto sign-in is on by
-- default: while a member is signed into the Waitimo portal, opening an
-- approved community board signs them in there too. Turning it off keeps that
-- board a guest view until they sign in on it explicitly.

CREATE TABLE IF NOT EXISTS "subscriber_community_access" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "subscriber_id" uuid NOT NULL REFERENCES "subscriber_accounts"("id") ON DELETE CASCADE,
  "community_id" uuid NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
  "auto_sign_in" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "subscriber_community_access_idx" ON "subscriber_community_access" ("subscriber_id", "community_id");
CREATE INDEX IF NOT EXISTS "subscriber_community_access_community_idx" ON "subscriber_community_access" ("community_id");
