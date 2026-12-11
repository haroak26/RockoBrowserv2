import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { communities, projects, waitlists } from "@shared/schema";

/**
 * Public page lookups always resolve through the workspace slug as well as the
 * page slug, so two workspaces can own pages with the same name.
 */

export async function loadProjectBySlug(slug: string) {
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.slug, slug.toLowerCase()))
    .limit(1);
  return row ?? null;
}

export async function loadWaitlistByPublicPath(
  workspaceSlug: string,
  waitlistSlug: string,
) {
  const [row] = await db
    .select({ waitlist: waitlists, project: projects })
    .from(waitlists)
    .innerJoin(projects, eq(projects.id, waitlists.projectId))
    .where(
      and(
        eq(projects.slug, workspaceSlug.toLowerCase()),
        eq(waitlists.slug, waitlistSlug.toLowerCase()),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function loadCommunityByPublicPath(
  workspaceSlug: string,
  communitySlug: string,
) {
  const [row] = await db
    .select({ community: communities, project: projects })
    .from(communities)
    .innerJoin(projects, eq(projects.id, communities.projectId))
    .where(
      and(
        eq(projects.slug, workspaceSlug.toLowerCase()),
        eq(communities.slug, communitySlug.toLowerCase()),
      ),
    )
    .limit(1);
  return row ?? null;
}
