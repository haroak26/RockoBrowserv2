-- Announcement banners are one line: a title plus an optional link, each with
-- an optional custom colour. The long-form body is no longer shown.
ALTER TABLE "announcements"
  ADD COLUMN IF NOT EXISTS "link_label" text,
  ADD COLUMN IF NOT EXISTS "link_url" text,
  ADD COLUMN IF NOT EXISTS "title_color" text,
  ADD COLUMN IF NOT EXISTS "link_color" text;

ALTER TABLE "announcements"
  ALTER COLUMN "body" DROP NOT NULL;
