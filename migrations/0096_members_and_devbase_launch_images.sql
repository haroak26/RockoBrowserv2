-- Align database names with the product language: waitlist members are
-- "members" and community logins are "member_accounts". Object-storage keys
-- for DevBase launch images move from featured-launch-images/ to
-- devbase/launch-images/ (existing objects are copied by the release script).
SET search_path TO public;

-- ── Tables ───────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.waitlist_subscribers') IS NOT NULL
    AND to_regclass('public.members') IS NULL THEN
    ALTER TABLE "waitlist_subscribers" RENAME TO "members";
  END IF;

  IF to_regclass('public.subscriber_accounts') IS NOT NULL
    AND to_regclass('public.member_accounts') IS NULL THEN
    ALTER TABLE "subscriber_accounts" RENAME TO "member_accounts";
  END IF;
END $$;

-- ── Columns ──────────────────────────────────────────────────────────────
DO $$
DECLARE pair record;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('broadcast_recipients', 'subscriber_id', 'member_id'),
      ('community_group_post_likes', 'subscriber_id', 'member_id'),
      ('community_posts', 'subscriber_id', 'member_id'),
      ('community_post_likes', 'subscriber_id', 'member_id'),
      ('community_post_comments', 'subscriber_id', 'member_id')
    ) AS v(table_name, old_name, new_name)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = pair.table_name
        AND column_name = pair.old_name
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = pair.table_name
        AND column_name = pair.new_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I RENAME COLUMN %I TO %I',
        pair.table_name, pair.old_name, pair.new_name
      );
    END IF;
  END LOOP;
END $$;

-- ── Indexes ──────────────────────────────────────────────────────────────
DO $$
DECLARE pair record;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('waitlist_subscribers_email_idx', 'members_email_idx'),
      ('waitlist_subscribers_waitlist_idx', 'members_waitlist_idx'),
      ('waitlist_subscribers_referral_idx', 'members_referral_idx'),
      ('waitlist_subscribers_referral_code_idx', 'members_referral_code_idx'),
      ('waitlist_subscribers_status_idx', 'members_status_idx'),
      ('waitlist_subscribers_referred_by_idx', 'members_referred_by_idx'),
      ('waitlist_subscribers_community_idx', 'members_community_idx'),
      ('subscriber_accounts_community_email_idx', 'member_accounts_community_email_idx'),
      ('subscriber_accounts_email_idx', 'member_accounts_email_idx'),
      ('broadcast_recipients_subscriber_idx', 'broadcast_recipients_member_idx'),
      ('community_group_post_likes_post_subscriber_idx', 'community_group_post_likes_post_member_idx'),
      ('community_post_likes_post_subscriber_idx', 'community_post_likes_post_member_idx')
    ) AS v(old_name, new_name)
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'i' AND c.relname = pair.old_name
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'i' AND c.relname = pair.new_name
    ) THEN
      EXECUTE format('ALTER INDEX %I RENAME TO %I', pair.old_name, pair.new_name);
    END IF;
  END LOOP;
END $$;

-- ── Constraints ──────────────────────────────────────────────────────────
DO $$
DECLARE pair record;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('members', 'waitlist_subscribers_pkey', 'members_pkey'),
      ('members', 'waitlist_subscribers_referral_code_unique', 'members_referral_code_unique'),
      ('members', 'waitlist_subscribers_waitlist_id_waitlists_id_fk', 'members_waitlist_id_waitlists_id_fk'),
      ('members', 'waitlist_subscribers_community_reviewed_by_users_id_fk', 'members_community_reviewed_by_users_id_fk'),
      ('member_accounts', 'subscriber_accounts_pkey', 'member_accounts_pkey'),
      ('member_accounts', 'subscriber_accounts_community_id_communities_id_fk', 'member_accounts_community_id_communities_id_fk'),
      ('member_accounts', 'subscriber_accounts_community_id_fkey', 'member_accounts_community_id_fkey'),
      ('broadcast_recipients', 'broadcast_recipients_subscriber_id_waitlist_subscribers_id_fk', 'broadcast_recipients_member_id_members_id_fk'),
      ('community_group_post_likes', 'community_group_post_likes_subscriber_id_subscriber_accounts_id', 'community_group_post_likes_member_id_member_accounts_id'),
      ('community_posts', 'community_posts_subscriber_id_subscriber_accounts_id_fk', 'community_posts_member_id_member_accounts_id_fk'),
      ('community_post_likes', 'community_post_likes_subscriber_id_subscriber_accounts_id_fk', 'community_post_likes_member_id_member_accounts_id_fk'),
      ('community_post_comments', 'community_post_comments_subscriber_id_subscriber_accounts_id_fk', 'community_post_comments_member_id_member_accounts_id_fk')
    ) AS v(table_name, old_name, new_name)
  LOOP
    IF to_regclass('public.' || pair.table_name) IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = pair.old_name
          AND conrelid = to_regclass('public.' || pair.table_name)
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = pair.new_name
          AND conrelid = to_regclass('public.' || pair.table_name)
      ) THEN
      EXECUTE format(
        'ALTER TABLE %I RENAME CONSTRAINT %I TO %I',
        pair.table_name, pair.old_name, pair.new_name
      );
    END IF;
  END LOOP;
END $$;

-- ── Constraints that drifted from the recorded migration history ─────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_account_kind_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_account_kind_check"
      CHECK ("account_kind" IN ('devbase', 'waitimo'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_devbase_newsletter_frequency_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_devbase_newsletter_frequency_check"
      CHECK ("devbase_newsletter_frequency" IN ('daily', 'weekly'));
  END IF;

  IF to_regclass('public.devbase_newsletter_subscribers') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'devbase_newsletter_subscribers_frequency_check'
        AND conrelid = 'public.devbase_newsletter_subscribers'::regclass
    ) THEN
    ALTER TABLE "devbase_newsletter_subscribers"
      ADD CONSTRAINT "devbase_newsletter_subscribers_frequency_check"
      CHECK ("frequency" IN ('daily', 'weekly'));
  END IF;
END $$;
