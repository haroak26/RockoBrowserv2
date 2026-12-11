import { and, eq, isNull } from "drizzle-orm";
import { db } from "../../db";
import { communities, projects, waitlists, type Community } from "@shared/schema";
import { defaultCommunityConfig, slugifyCommunityName } from "@shared/community";
import { ensureCommunitySchema } from "./schema";

/**
 * Community slugs are globally unique, but they are derived from the workspace
 * name — and many projects share a name. Suffix the slug until it is free.
 */
async function uniqueCommunitySlug(base: string, projectId: string): Promise<string> {
  const root = (base || "community").slice(0, 42).replace(/-+$/g, "") || "community";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? root : `${root}-${attempt + 1}`.slice(0, 48);
    const [owner] = await db
      .select({ projectId: communities.projectId })
      .from(communities)
      .where(eq(communities.slug, candidate))
      .limit(1);
    if (!owner || owner.projectId === projectId) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`.slice(0, 48);
}

/**
 * Communities are part of every project, not an optional setup step. Creating
 * a workspace (or opening a workspace-level community screen for an older project)
 * ensures the published row exists, so no surface can show "set up your
 * community first" or drop feedback/changelog writes on the floor.
 */
export async function ensureProjectCommunity(
  projectId: string,
  createdBy?: string | null,
): Promise<Community | null> {
  await ensureCommunitySchema();

  const [existing] = await db
    .select()
    .from(communities)
    .where(eq(communities.projectId, projectId))
    .limit(1);

  if (existing) {
    if (existing.status === "published" && existing.publishedAt) return existing;
    const [healed] = await db
      .update(communities)
      .set({
        status: "published",
        publishedAt: existing.publishedAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(communities.id, existing.id))
      .returning();
    return healed ?? existing;
  }

  const [project] = await db
    .select({ name: projects.name, brandColor: projects.brandColor })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) return null;

  const name = `${project.name} Community`.slice(0, 60);
  const slug = await uniqueCommunitySlug(slugifyCommunityName(name), projectId);
  const config = defaultCommunityConfig(name);
  // New communities inherit the workspace brand colour; the built-in green is
  // only a fallback for workspaces without one.
  config.accent = project.brandColor ?? config.accent;
  const [created] = await db
    .insert(communities)
    .values({
      projectId,
      createdBy: createdBy ?? null,
      name,
      slug,
      config,
      status: "published",
      publishedAt: new Date(),
    })
    .onConflictDoNothing({ target: communities.projectId })
    .returning();

  if (!created) {
    const [raced] = await db
      .select()
      .from(communities)
      .where(eq(communities.projectId, projectId))
      .limit(1);
    return raced ?? null;
  }

  // Existing waitlists join the new community by default; owners can opt out
  // from the community editor.
  await db
    .update(waitlists)
    .set({ communityId: created.id, updatedAt: new Date() })
    .where(and(eq(waitlists.projectId, projectId), isNull(waitlists.communityId)));

  return created;
}
