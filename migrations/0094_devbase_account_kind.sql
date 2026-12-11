-- DevBase launches a lightweight account that can upvote and comment only.
-- Waitimo accounts keep full workspace/launch access. Existing rows are the
-- legacy full accounts, so the default must stay "waitimo".
SET search_path TO public;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "account_kind" text NOT NULL DEFAULT 'waitimo';

-- Keep the stored values to the two supported account kinds.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_account_kind_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_account_kind_check"
      CHECK ("account_kind" IN ('devbase', 'waitimo'));
  END IF;
END $$;
