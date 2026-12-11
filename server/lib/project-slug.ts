import { sql } from "drizzle-orm";
import { db } from "../db";
import { projects } from "@shared/schema";
import { isReservedSiteSlug } from "@shared/host";

type Executor = Pick<typeof db, "select">;

const SUPPORT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Generates a support code in the format XXXX-XXXX (uppercase letters and digits). */
export function generateSupportCode(): string {
  const chars: string[] = [];
  for (let i = 0; i < 8; i++) {
    chars.push(SUPPORT_CODE_ALPHABET[Math.floor(Math.random() * SUPPORT_CODE_ALPHABET.length)]);
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

/** Generates a support code that no existing project uses. */
export async function generateUniqueSupportCode(executor: Executor = db): Promise<string> {
  const rows = await executor.select({ supportCode: projects.supportCode }).from(projects);
  const taken = new Set(rows.map((r) => r.supportCode).filter(Boolean));
  for (let i = 0; i < 100; i++) {
    const code = generateSupportCode();
    if (!taken.has(code)) return code;
  }
  return generateSupportCode();
}

/** Converts a workspace name into a URL-safe slug. */
export function slugifyProjectName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return base || "project";
}

/**
 * Deletes projects whose owner no longer exists. Older account deletions could
 * leave these rows behind (owner_id has no foreign key), and they keep
 * reserving workspace slugs and email addresses for good.
 */
export async function pruneOrphanedProjects(): Promise<number> {
  const orphanProjects = sql`
    SELECT p."id" FROM "projects" p
    WHERE NOT EXISTS (
      SELECT 1 FROM "users" u WHERE u.id = p."owner_id"
    )
  `;
  const tableExists = async (name: string): Promise<boolean> => {
    const result = await db.execute<{ present: boolean }>(
      sql`SELECT to_regclass(${`public.${name}`}) IS NOT NULL AS present`,
    );
    return Boolean(result.rows[0]?.present);
  };

  // These tables have no foreign key to projects, so clean them explicitly.
  if (await tableExists("project_members")) {
    await db.execute(sql`DELETE FROM "project_members" WHERE "project_id" IN (${orphanProjects})`);
  }
  if (await tableExists("onboarding_sessions")) {
    await db.execute(
      sql`DELETE FROM "onboarding_sessions" WHERE "user_id" NOT IN (SELECT "id" FROM "users")`,
    );
    await db.execute(sql`DELETE FROM "onboarding_sessions" WHERE "project_id" IN (${orphanProjects})`);
  }
  const result = await db.execute<{ id: string }>(sql`
    DELETE FROM "projects" p
    WHERE NOT EXISTS (
      SELECT 1 FROM "users" u WHERE u.id = p."owner_id"
    )
    RETURNING p."id"
  `);
  const removed = result.rows.length;
  if (removed > 0) {
    console.warn(`[projects] removed ${removed} orphaned project(s)`);
  }
  return removed;
}

/** Returns a slug derived from the workspace name that no other project uses. */
export async function generateUniqueProjectSlug(
  name: string,
  excludeProjectId?: string,
  executor: Executor = db,
): Promise<string> {
  const base = slugifyProjectName(name);
  const safeBase = isReservedSiteSlug(base) ? `${base}-workspace` : base;
  const rows = await executor.select({ id: projects.id, slug: projects.slug }).from(projects);
  const taken = new Set(rows.filter((r) => r.id !== excludeProjectId).map((r) => r.slug));
  if (!taken.has(safeBase)) return safeBase;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${safeBase}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${safeBase}-${Date.now()}`;
}
