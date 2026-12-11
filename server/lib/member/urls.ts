import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db";
import { customDomains } from "@shared/schema";
import { workspaceSiteOrigin } from "@shared/public-urls";

async function activeCommunityHostnames(communityId: string): Promise<string[]> {
  const rows = await db
    .select({ hostname: customDomains.hostname })
    .from(customDomains)
    .where(
      and(
        eq(customDomains.communityId, communityId),
        eq(customDomains.status, "active"),
      ),
    )
    .orderBy(desc(customDomains.createdAt));
  return rows
    .map((row) => row.hostname.trim().toLowerCase())
    .filter(Boolean);
}

export async function communityBaseUrl(
  communityId: string,
  workspaceSlug: string,
): Promise<string> {
  const [hostname] = await activeCommunityHostnames(communityId);
  return hostname ? `https://${hostname}` : workspaceSiteOrigin(workspaceSlug);
}

export async function communityOrigins(
  communityId: string,
  workspaceSlug: string,
): Promise<Set<string>> {
  const hostnames = await activeCommunityHostnames(communityId);
  return new Set([
    workspaceSiteOrigin(workspaceSlug),
    ...hostnames.map((host) => `https://${host}`),
  ]);
}
