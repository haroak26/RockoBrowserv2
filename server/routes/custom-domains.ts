import type { Express, Request, Response } from "express";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  communities,
  customDomains,
  PLAN_LIMITS,
  projects,
  waitlists,
  type CustomDomain,
  type PlanTier,
  type User,
} from "@shared/schema";
import { communityRoleCanWrite, normalizeCommunityConfig } from "@shared/community";
import { normalizeWaitlistConfig, normalizeWaitlistTemplate } from "@shared/waitlist";
import {
  canClaimPlatformCustomDomain,
  customDomainHostname,
  isAppHost,
  workspaceSlugFromSiteHost,
} from "@shared/host";
import { apiRateLimiter, checkPlanLimit, requireAuth } from "./helpers";
import { isAdminUserId } from "../staff";
import { ensureCommunitySchema } from "../lib/community/schema";
import { ensureProjectCommunity } from "../lib/community/defaults";
import {
  addCustomDomain,
  customDomainCnameTarget,
  customDomainsConfigured,
  getCustomDomain,
  removeCustomDomain,
  workspaceSiteCnameTarget,
  workspaceSiteDomain,
} from "../lib/cloudflare-domains";
import { getPublicWaitlistPayload } from "./waitlists";
import { getPublicCommunityPayload } from "./communities";

const HOSTNAME_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

/** Hosts owned by the app itself — never connectable. */
const RESERVED_SUFFIXES = [
  "askrocko.com",
  "askrocko.co.uk",
  "askrocko.site",
  "pages.dev",
  "onrender.com",
  "replit.dev",
  "repl.co",
  "replit.app",
  "vercel.app",
  "netlify.app",
  "localhost",
];

const connectDomainSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  targetType: z.enum(["waitlist", "community", "project"]),
  /** Required for waitlists; a workspace has at most one community. */
  targetId: z.string().uuid().optional(),
  hostname: z.string().trim().min(3).max(253),
});

function currentUser(req: Request): User {
  return req.user as User;
}

async function resolveProjectId(
  req: Request,
  res: Response,
  projectId?: string | null,
  write = false,
): Promise<string | null> {
  const user = currentUser(req);
  const resolved = projectId || user.lastProjectId || "";
  if (!resolved) {
    res.status(400).json({ message: "No workspace selected" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, resolved);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (write && !communityRoleCanWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return resolved;
}

async function planForProject(projectId: string): Promise<PlanTier> {
  const subscription = await storage.getSubscription(projectId);
  return ((subscription?.plan as PlanTier) ?? "free");
}

/** Accepts "example.com", "https://example.com/path", "Example.com:443". */
function normalizeHostname(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  if (value.length > 253 || !HOSTNAME_RE.test(value)) return null;
  return value;
}

/** Hosts the platform owns, including app hosts and deployment infrastructure. */
function isReservedHostname(value: string): boolean {
  if (isAppHost(value)) return true;
  if (RESERVED_SUFFIXES.some((suffix) => value === suffix || value.endsWith(`.${suffix}`))) {
    return true;
  }
  const publicHost = (process.env.PUBLIC_HOSTNAME ?? "").toLowerCase();
  return Boolean(publicHost && (value === publicHost || value.endsWith(`.${publicHost}`)));
}

function platformOwnerEmails(): string[] {
  return (process.env.PLATFORM_DOMAIN_OWNER_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Reserved hosts are off limits to customers, but the operator must be able to
 * host Rocko's own pages (for example community.askrocko.com).
 */
async function canConnectHostname(user: User, hostname: string): Promise<boolean> {
  if (!isReservedHostname(hostname)) return true;
  return canClaimPlatformCustomDomain({
    hostname,
    email: user.email,
    emailVerified: user.emailVerified,
    isAdmin: await isAdminUserId(user.id),
    allowlist: platformOwnerEmails(),
  });
}

function serializeDomain(row: CustomDomain) {
  return {
    id: row.id,
    hostname: row.hostname,
    status: row.status,
    // Always report the current target so rows created before the tenant
    // project split don't keep showing the old app-project CNAME.
    cnameTarget: customDomainCnameTarget(),
    verificationName: row.verificationName,
    verificationValue: row.verificationValue,
    errorMessage: row.errorMessage,
    lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Keeps the target's stored config in sync so referral links use the domain. */
async function syncTargetHost(row: Pick<CustomDomain, "waitlistId" | "communityId">): Promise<void> {
  // A project-level domain has no public page to update yet.
  if (!row.waitlistId && !row.communityId) return;
  const [active] = await db
    .select({ hostname: customDomains.hostname })
    .from(customDomains)
    .where(
      and(
        row.waitlistId
          ? eq(customDomains.waitlistId, row.waitlistId)
          : eq(customDomains.communityId, row.communityId as string),
        eq(customDomains.status, "active"),
      ),
    )
    .orderBy(desc(customDomains.createdAt))
    .limit(1);
  const hostname = active?.hostname ?? "";

  if (row.waitlistId) {
    const [waitlist] = await db.select().from(waitlists).where(eq(waitlists.id, row.waitlistId));
    if (!waitlist) return;
    const config = normalizeWaitlistConfig(
      waitlist.config,
      normalizeWaitlistTemplate(waitlist.template),
      waitlist.name,
    );
    await db
      .update(waitlists)
      .set({ config: { ...config, customDomain: hostname }, updatedAt: new Date() })
      .where(eq(waitlists.id, row.waitlistId));
    return;
  }
  if (row.communityId) {
    const [community] = await db.select().from(communities).where(eq(communities.id, row.communityId));
    if (!community) return;
    const config = normalizeCommunityConfig(community.config, community.name);
    await db
      .update(communities)
      .set({ config: { ...config, customDomain: hostname }, updatedAt: new Date() })
      .where(eq(communities.id, row.communityId));
  }
}

export function registerCustomDomainRoutes(app: Express): void {
  /* ── Owner: list connected domains + limits ─────────────────────── */

  app.get("/api/domains", requireAuth, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;

      const rows = await db
        .select()
        .from(customDomains)
        .where(eq(customDomains.projectId, projectId))
        .orderBy(desc(customDomains.createdAt));
      const plan = await planForProject(projectId);
      const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;

      const waitlistIds = rows.map((row) => row.waitlistId).filter((id): id is string => !!id);
      const communityIds = rows.map((row) => row.communityId).filter((id): id is string => !!id);
      const waitlistRows = waitlistIds.length
        ? await db
            .select({ id: waitlists.id, name: waitlists.name, slug: waitlists.slug })
            .from(waitlists)
            .where(inArray(waitlists.id, waitlistIds))
        : [];
      const communityRows = communityIds.length
        ? await db
            .select({ id: communities.id, name: communities.name, slug: communities.slug })
            .from(communities)
            .where(inArray(communities.id, communityIds))
        : [];
      const waitlistMap = new Map(waitlistRows.map((row) => [row.id, row]));
      const communityMap = new Map(communityRows.map((row) => [row.id, row]));

      return res.json({
        configured: customDomainsConfigured(),
        limits: {
          waitlist: limits.customWaitlistDomains,
          community: limits.customCommunityDomains,
        },
        plan,
        domains: rows.map((row) => {
          const target = row.waitlistId
            ? waitlistMap.get(row.waitlistId)
            : row.communityId
              ? communityMap.get(row.communityId)
              : null;
          return {
            ...serializeDomain(row),
            targetType: row.waitlistId
              ? "waitlist"
              : row.communityId
                ? "community"
                : "project",
            targetId: row.waitlistId ?? row.communityId,
            targetName: target?.name ?? null,
            targetSlug: target?.slug ?? null,
          };
        }),
      });
    } catch (err) {
      console.error("[domains] list failed:", err);
      return res.status(500).json({ message: "Failed to load domains" });
    }
  });

  /* ── Owner: connect a domain ────────────────────────────────────── */

  app.post("/api/domains", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      if (!customDomainsConfigured()) {
        return res.status(503).json({
          message: "Custom domains are not available yet. Please contact support.",
        });
      }
      const parsed = connectDomainSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0].message });
      }
      const projectId = await resolveProjectId(req, res, parsed.data.projectId, true);
      if (!projectId) return;

      const normalized = normalizeHostname(parsed.data.hostname);
      if (!normalized) {
        return res.status(400).json({
          message: "Enter a valid domain like yourdomain.com (app domains can't be used).",
        });
      }
      // Waitlists and communities always live on their preset subdomain.
      const hostname = customDomainHostname(parsed.data.targetType, normalized);
      if (!hostname || hostname.length > 253 || !HOSTNAME_RE.test(hostname)) {
        return res.status(400).json({
          message: "Enter a valid domain like yourdomain.com (app domains can't be used).",
        });
      }
      if (!(await canConnectHostname(currentUser(req), hostname))) {
        return res.status(400).json({
          message: "That domain is reserved by Rocko. Enter a domain you own.",
        });
      }

      // The target must belong to this workspace. "project" reserves the domain
      // before a public page exists; it is attached to the first waitlist (or
      // the community) when one is created.
      let waitlistId: string | null = null;
      let communityId: string | null = null;
      if (parsed.data.targetType === "waitlist") {
        if (!parsed.data.targetId) {
          return res.status(400).json({ message: "Choose a waitlist to connect" });
        }
        const [waitlist] = await db
          .select({ id: waitlists.id, projectId: waitlists.projectId })
          .from(waitlists)
          .where(eq(waitlists.id, parsed.data.targetId));
        if (!waitlist || waitlist.projectId !== projectId) {
          return res.status(404).json({ message: "Waitlist not found" });
        }
        waitlistId = waitlist.id;
      } else if (parsed.data.targetType === "community") {
        const community = await ensureProjectCommunity(projectId, currentUser(req).id);
        if (!community) {
          return res.status(404).json({ message: "Community not found" });
        }
        communityId = community.id;
      }

      const plan = await planForProject(projectId);
      const limitKey =
        communityId === null ? "customWaitlistDomains" : ("customCommunityDomains" as const);
      const existing = await db
        .select({ id: customDomains.id })
        .from(customDomains)
        .where(
          and(
            eq(customDomains.projectId, projectId),
            waitlistId
              ? eq(customDomains.waitlistId, waitlistId)
              : communityId
                ? eq(customDomains.communityId, communityId)
                : and(
                    isNull(customDomains.waitlistId),
                    isNull(customDomains.communityId),
                  ),
          ),
        );
      const limit = checkPlanLimit(plan, limitKey, existing.length);
      if (!limit.allowed) {
        return res.status(402).json({ message: limit.message, code: "plan_limit", limit: limit.limit });
      }

      const [duplicate] = await db
        .select({ id: customDomains.id })
        .from(customDomains)
        .where(eq(customDomains.hostname, hostname));
      if (duplicate) {
        return res.status(409).json({ message: "That domain is already connected" });
      }

      const provisioned = await addCustomDomain(hostname);
      const [created] = await db
        .insert(customDomains)
        .values({
          projectId,
          waitlistId,
          communityId,
          hostname,
          status: provisioned.status,
          cnameTarget: provisioned.cnameTarget,
          verificationName: provisioned.verificationName,
          verificationValue: provisioned.verificationValue,
          errorMessage: provisioned.errorMessage,
          lastCheckedAt: new Date(),
        })
        .returning();
      await syncTargetHost(created);
      return res.status(201).json({ domain: serializeDomain(created), configured: true });
    } catch (err) {
      console.error("[domains] connect failed:", err);
      const message = err instanceof Error ? err.message : "Failed to connect the domain";
      // Provider failures are a 4xx here: the app proxy sits behind Cloudflare,
      // which can replace an upstream 502 with a generic error page and hide
      // the actionable message from the owner.
      return res.status(422).json({ message });
    }
  });

  /* ── Owner: refresh provider status ─────────────────────────────── */

  app.post("/api/domains/:id/refresh", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.body?.projectId as string | undefined, true);
      if (!projectId) return;

      const [row] = await db
        .select()
        .from(customDomains)
        .where(and(eq(customDomains.id, String(req.params.id)), eq(customDomains.projectId, projectId)));
      if (!row) return res.status(404).json({ message: "Domain not found" });

      if (!customDomainsConfigured()) {
        return res.status(503).json({ message: "Custom domains are not available yet" });
      }

      const provider = await getCustomDomain(row.hostname);
      const [updated] = await db
        .update(customDomains)
        .set({
          status: provider.status,
          cnameTarget: provider.cnameTarget,
          verificationName: provider.verificationName ?? row.verificationName,
          verificationValue: provider.verificationValue ?? row.verificationValue,
          errorMessage: provider.errorMessage,
          lastCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(customDomains.id, row.id))
        .returning();
      await syncTargetHost(updated);
      return res.json({ domain: serializeDomain(updated) });
    } catch (err) {
      console.error("[domains] refresh failed:", err);
      return res.status(422).json({
        message: err instanceof Error ? err.message : "Could not check the domain",
      });
    }
  });

  /* ── Owner: disconnect ──────────────────────────────────────────── */

  app.delete("/api/domains/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectId(req, res, req.query.projectId as string | undefined, true);
      if (!projectId) return;

      const [row] = await db
        .select()
        .from(customDomains)
        .where(and(eq(customDomains.id, String(req.params.id)), eq(customDomains.projectId, projectId)));
      if (!row) return res.status(404).json({ message: "Domain not found" });

      if (customDomainsConfigured()) {
        // Already-gone domains shouldn't block cleanup of the local row.
        await removeCustomDomain(row.hostname).catch((err) => {
          console.error("[domains] provider delete failed:", err);
        });
      }
      await db.delete(customDomains).where(eq(customDomains.id, row.id));
      await syncTargetHost(row);
      return res.json({ ok: true });
    } catch (err) {
      console.error("[domains] disconnect failed:", err);
      return res.status(500).json({ message: "Failed to disconnect the domain" });
    }
  });

  /* ── Public: resolve a hostname to its page ─────────────────────── */

  /**
   * Lightweight slug → custom hostname lookup used by the Pages middleware to
   * redirect app-host URLs to the canonical custom domain before the SPA loads.
   * Never builds the page payload; safe to cache aggressively at the edge.
   */
  app.get("/api/public/domain/canonical", async (req, res) => {
    try {
      await ensureCommunitySchema();
      const type = String(req.query.type ?? "");
      const slug = String(req.query.slug ?? "").trim().toLowerCase();
      const workspaceSlug = String(req.query.workspace ?? "").trim().toLowerCase();
      if ((type !== "waitlist" && type !== "community") || !slug || !workspaceSlug) {
        return res.status(400).json({ message: "Missing type, workspace or slug" });
      }

      const [row] =
        type === "waitlist"
          ? await db
              .select({ hostname: customDomains.hostname })
              .from(customDomains)
              .innerJoin(waitlists, eq(waitlists.id, customDomains.waitlistId))
              .innerJoin(projects, eq(projects.id, waitlists.projectId))
              .where(
                and(
                  eq(customDomains.status, "active"),
                  eq(projects.slug, workspaceSlug),
                  eq(waitlists.slug, slug),
                  ne(waitlists.status, "draft"),
                ),
              )
              .orderBy(desc(customDomains.createdAt))
              .limit(1)
          : await db
              .select({ hostname: customDomains.hostname })
              .from(customDomains)
              .innerJoin(communities, eq(communities.id, customDomains.communityId))
              .innerJoin(projects, eq(projects.id, communities.projectId))
              .where(
                and(
                  eq(customDomains.status, "active"),
                  eq(projects.slug, workspaceSlug),
                  eq(communities.slug, slug),
                ),
              )
              .orderBy(desc(customDomains.createdAt))
              .limit(1);

      if (!row) return res.status(404).json({ message: "No custom domain" });

      res.set("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
      res.set("X-Rocko-Cache", "public");
      return res.json({ hostname: row.hostname });
    } catch (err) {
      console.error("[domains] canonical lookup failed:", err);
      return res.status(500).json({ message: "Failed to resolve the domain" });
    }
  });

  app.get("/api/public/domain", async (req, res) => {
    try {
      await ensureCommunitySchema();
      const host = String(req.query.host ?? "").trim().toLowerCase();
      if (!host) return res.status(400).json({ message: "Missing host" });

      const siteWorkspaceSlug = workspaceSlugFromSiteHost(host, workspaceSiteDomain());
      if (siteWorkspaceSlug) {
        const [project] = await db
          .select({ id: projects.id, name: projects.name, slug: projects.slug })
          .from(projects)
          .where(eq(projects.slug, siteWorkspaceSlug))
          .limit(1);
        if (!project) return res.status(404).json({ message: "Unknown workspace site" });

        const [community] = await db
          .select({
            slug: communities.slug,
            name: communities.name,
            launchedAt: communities.launchedAt,
          })
          .from(communities)
          .where(eq(communities.projectId, project.id))
          .limit(1);
        const siteWaitlists = await db
          .select({ slug: waitlists.slug, name: waitlists.name })
          .from(waitlists)
          .where(and(eq(waitlists.projectId, project.id), ne(waitlists.status, "draft")))
          .orderBy(waitlists.createdAt);

        let root: { type: "community" | "waitlist"; slug: string; payload: unknown } | null = null;
        // A launched community owns the workspace root, public or private. A
        // private board sends visitors to member auth; it must not fall through
        // to the waitlist. Before launch the waitlist stays the root surface.
        if (community?.launchedAt) {
          const payload = await getPublicCommunityPayload(project.slug, community.slug);
          root = { type: "community", slug: community.slug, payload };
        }
        if (!root) {
          for (const waitlist of siteWaitlists) {
            const payload = await getPublicWaitlistPayload(project.slug, waitlist.slug);
            if (payload) {
              root = { type: "waitlist", slug: waitlist.slug, payload };
              break;
            }
          }
        }

        res.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
        res.set("X-Rocko-Cache", "public");
        return res.json({
          domain: {
            type: "site",
            workspaceSlug: project.slug,
            slug: root?.slug ?? "",
            name: project.name,
            status: "active",
            published: Boolean(root),
            payload: root?.payload,
            site: {
              community: community ? { slug: community.slug, name: community.name } : null,
              waitlists: siteWaitlists,
              rootType: root?.type ?? null,
              rootSlug: root?.slug ?? null,
              cnameTarget: workspaceSiteCnameTarget(),
            },
          },
        });
      }

      const [row] = await db
        .select()
        .from(customDomains)
        .where(eq(customDomains.hostname, host))
        .limit(1);
      if (!row) return res.status(404).json({ message: "Unknown domain" });

      res.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
      res.set("X-Rocko-Cache", "public");

      if (row.waitlistId) {
        const [waitlist] = await db
          .select({
            slug: waitlists.slug,
            name: waitlists.name,
            status: waitlists.status,
            workspaceSlug: projects.slug,
          })
          .from(waitlists)
          .innerJoin(projects, eq(projects.id, waitlists.projectId))
          .where(eq(waitlists.id, row.waitlistId));
        if (!waitlist) return res.status(404).json({ message: "Unknown domain" });
        // Ship the page payload with the resolution so the SPA can render in
        // one round trip. Only active domains get content: a pending/errored
        // domain must not leak a page payload from the resolver.
        const payload =
          row.status === "active"
            ? await getPublicWaitlistPayload(waitlist.workspaceSlug, waitlist.slug)
            : null;
        return res.json({
          domain: {
            type: "waitlist",
            workspaceSlug: waitlist.workspaceSlug,
            slug: waitlist.slug,
            name: waitlist.name,
            status: row.status,
            published:
              waitlist.status === "published" ||
              waitlist.status === "paused" ||
              waitlist.status === "closed",
            payload: payload ?? undefined,
          },
        });
      }

      if (row.communityId) {
        const [community] = await db
          .select({
            slug: communities.slug,
            name: communities.name,
            workspaceSlug: projects.slug,
          })
          .from(communities)
          .innerJoin(projects, eq(projects.id, communities.projectId))
          .where(eq(communities.id, row.communityId));
        if (!community) return res.status(404).json({ message: "Unknown domain" });
        const payload =
          row.status === "active"
            ? await getPublicCommunityPayload(community.workspaceSlug, community.slug)
            : null;
        return res.json({
          domain: {
            type: "community",
            workspaceSlug: community.workspaceSlug,
            slug: community.slug,
            name: community.name,
            status: row.status,
            // Communities have no draft state; an existing row is always live.
            published: true,
            payload: payload ?? undefined,
          },
        });
      }

      return res.status(404).json({ message: "Unknown domain" });
    } catch (err) {
      console.error("[domains] resolve failed:", err);
      return res.status(500).json({ message: "Failed to resolve the domain" });
    }
  });
}
