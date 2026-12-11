-- Feedback triage: "new" is renamed to "pending" and "in_review" joins the pipeline.
ALTER TABLE "community_posts" ALTER COLUMN "status" SET DEFAULT 'pending';
ALTER TABLE "community_feedback_items" ALTER COLUMN "status" SET DEFAULT 'pending';
UPDATE "community_posts" SET "status" = 'pending' WHERE "status" = 'new';
UPDATE "community_feedback_items" SET "status" = 'pending' WHERE "status" = 'new';
