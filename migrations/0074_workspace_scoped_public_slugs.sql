-- Public waitlist and community URLs are scoped to their workspace, so the
-- same page slug can exist in two workspaces without colliding.
ALTER TABLE "waitlists" DROP CONSTRAINT IF EXISTS "waitlists_slug_unique";
DROP INDEX IF EXISTS "waitlists_slug_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "waitlists_project_slug_idx" ON "waitlists" ("project_id", "slug");

-- Community slugs stay globally unique; their public URL is still workspace-scoped.
DROP INDEX IF EXISTS "communities_project_slug_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "communities_slug_idx" ON "communities" ("slug");
