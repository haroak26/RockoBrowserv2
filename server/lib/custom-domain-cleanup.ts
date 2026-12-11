import { inArray } from "drizzle-orm";
import { db } from "../db";
import { customDomains } from "@shared/schema";
import { customDomainsConfigured, removeCustomDomain } from "./cloudflare-domains";

/**
 * Removes every customer hostname attached to the given workspaces from the
 * Pages project before their database rows cascade away. Without this, deleting
 * a workspace or account leaves the domain bound in Cloudflare forever.
 *
 * Returns one message per hostname Cloudflare could not release. An empty array
 * means every domain was removed (or there was nothing to remove).
 */
export async function removeProjectCustomDomains(projectIds: string[]): Promise<string[]> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({ hostname: customDomains.hostname })
    .from(customDomains)
    .where(inArray(customDomains.projectId, projectIds));
  if (rows.length === 0) return [];
  if (!customDomainsConfigured()) {
    return rows.map((row) => `${row.hostname}: Cloudflare credentials are not configured`);
  }

  const failures: string[] = [];
  for (const row of rows) {
    try {
      await removeCustomDomain(row.hostname);
    } catch (err) {
      failures.push(`${row.hostname}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }
  return failures;
}
