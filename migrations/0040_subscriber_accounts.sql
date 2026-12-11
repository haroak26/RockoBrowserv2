-- Subscriber portal accounts: lightweight accounts for waitlist subscribers,
-- deliberately separate from product users. Created after a subscriber
-- verifies their email; access uses the generated password or a magic link.

CREATE TABLE IF NOT EXISTS "subscriber_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" text NOT NULL,
  "name" text,
  "password" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "email_verified_at" timestamp DEFAULT now() NOT NULL,
  "magic_token" text,
  "magic_token_expires_at" timestamp,
  "last_login_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "subscriber_accounts_email_idx" ON "subscriber_accounts" ("email");
