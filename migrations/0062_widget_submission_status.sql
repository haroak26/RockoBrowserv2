-- Widget submissions gain a triage status so the dashboard can tell notes that
-- still need review (`new`) apart from ones already looked at (`triaged`).
-- Idempotent so it is safe to re-run / db:push over.

SET search_path TO public;

ALTER TABLE "widget_submissions" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'new' NOT NULL;

CREATE INDEX IF NOT EXISTS "widget_submissions_widget_status_idx"
  ON "widget_submissions" ("widget_id", "status");
