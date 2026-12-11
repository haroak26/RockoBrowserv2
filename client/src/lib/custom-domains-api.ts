/**
 * Custom domains API client, owner connect/verify/disconnect plus the public
 * hostname resolver used by the tenant bundle when a visitor arrives on a
 * connected domain.
 */

import {
  DEFAULT_APP_HOSTS,
  isAppOwnedHost,
  type CustomDomainPresetTarget,
} from "@shared/host";

/**
 * "project" is a domain reserved before a page exists. It is attached to the
 * first waitlist created afterwards (or to the community when there is no
 * waitlist).
 */
export type CustomDomainTargetType = CustomDomainPresetTarget | "project";
export type CustomDomainStatus = "pending" | "active" | "error";

/**
 * Hosts owned by the app itself, never redirect to a custom domain. The
 * canonical list lives in shared/host.ts so the server, the Pages Functions
 * and both bundles agree on what counts as an app host.
 */
export function isAppHost(hostname: string): boolean {
  return isAppOwnedHost(hostname, DEFAULT_APP_HOSTS);
}

export type CustomDomainRow = {
  id: string;
  hostname: string;
  status: CustomDomainStatus;
  cnameTarget: string | null;
  verificationName: string | null;
  verificationValue: string | null;
  errorMessage: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  targetType: CustomDomainTargetType;
  targetId: string | null;
  targetName: string | null;
  targetSlug: string | null;
};

export type DomainsResponse = {
  configured: boolean;
  plan: string;
  limits: { waitlist: number | "unlimited"; community: number | "unlimited" };
  domains: CustomDomainRow[];
};

export type WorkspaceSiteInfo = {
  community: { slug: string; name: string } | null;
  waitlists: { slug: string; name: string }[];
  rootType: "community" | "waitlist" | null;
  rootSlug: string | null;
  cnameTarget?: string | null;
};

export type ResolvedDomain = {
  type: CustomDomainTargetType | "site";
  workspaceSlug: string;
  slug: string;
  name: string;
  status: CustomDomainStatus;
  published: boolean;
  /** Full public page payload, when the API could build it (public pages). */
  payload?: unknown;
  /** Present when the host is a free `<workspace>.askrocko.site` address. */
  site?: WorkspaceSiteInfo;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}

function normalizeRow(raw: unknown): CustomDomainRow | null {
  const row = (raw ?? {}) as Partial<CustomDomainRow>;
  if (!row.id) return null;
  const status: CustomDomainStatus =
    row.status === "active" ? "active" : row.status === "error" ? "error" : "pending";
  return {
    id: String(row.id),
    hostname: String(row.hostname ?? ""),
    status,
    cnameTarget: row.cnameTarget ?? null,
    verificationName: row.verificationName ?? null,
    verificationValue: row.verificationValue ?? null,
    errorMessage: row.errorMessage ?? null,
    lastCheckedAt: row.lastCheckedAt ?? null,
    createdAt: String(row.createdAt ?? ""),
    targetType:
      row.targetType === "community"
        ? "community"
        : row.targetType === "project"
          ? "project"
          : "waitlist",
    targetId: row.targetId ?? null,
    targetName: row.targetName ?? null,
    targetSlug: row.targetSlug ?? null,
  };
}

export async function fetchDomains(projectId: string): Promise<DomainsResponse> {
  const data = await request<{ configured?: boolean; plan?: string; limits?: unknown; domains?: unknown }>(
    `/api/domains?projectId=${encodeURIComponent(projectId)}`,
  );
  const limits = (data.limits ?? {}) as { waitlist?: number | "unlimited"; community?: number | "unlimited" };
  return {
    configured: data.configured !== false,
    plan: String(data.plan ?? "free"),
    limits: {
      waitlist: limits.waitlist === "unlimited" ? "unlimited" : Number(limits.waitlist ?? 0),
      community: limits.community === "unlimited" ? "unlimited" : Number(limits.community ?? 0),
    },
    domains: Array.isArray(data.domains)
      ? data.domains.map(normalizeRow).filter((row): row is CustomDomainRow => !!row)
      : [],
  };
}

export async function connectDomain(input: {
  projectId: string;
  targetType: CustomDomainTargetType;
  /** Required for waitlists; communities resolve via the workspace. */
  targetId?: string;
  hostname: string;
}): Promise<CustomDomainRow> {
  const data = await request<{ domain: unknown }>("/api/domains", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const row = normalizeRow(data.domain);
  if (!row) throw new Error("Unexpected response");
  return row;
}

export async function refreshDomain(id: string, projectId: string): Promise<CustomDomainRow> {
  const data = await request<{ domain: unknown }>(
    `/api/domains/${encodeURIComponent(id)}/refresh`,
    { method: "POST", body: JSON.stringify({ projectId }) },
  );
  const row = normalizeRow(data.domain);
  if (!row) throw new Error("Unexpected response");
  return row;
}

export async function disconnectDomain(id: string, projectId: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/domains/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

export async function resolveCustomDomainHost(host: string): Promise<ResolvedDomain | null> {
  const res = await fetch(`/api/public/domain?host=${encodeURIComponent(host)}`, {
    credentials: "include",
  });
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { domain?: Partial<ResolvedDomain> } | null;
  if (!data?.domain?.slug && data?.domain?.type !== "site") return null;
  const rawSite = data.domain.site as Partial<WorkspaceSiteInfo> | undefined;
  return {
    type:
      data.domain.type === "community"
        ? "community"
        : data.domain.type === "site"
          ? "site"
          : "waitlist",
    workspaceSlug: String(data.domain.workspaceSlug ?? ""),
    slug: String(data.domain.slug ?? ""),
    name: String(data.domain.name ?? ""),
    status: data.domain.status === "active" ? "active" : data.domain.status === "error" ? "error" : "pending",
    published: Boolean(data.domain.published),
    payload: data.domain.payload,
    site: rawSite
      ? {
          community: rawSite.community ?? null,
          waitlists: Array.isArray(rawSite.waitlists) ? rawSite.waitlists : [],
          rootType:
            rawSite.rootType === "community" || rawSite.rootType === "waitlist"
              ? rawSite.rootType
              : null,
          rootSlug: rawSite.rootSlug ?? null,
          cnameTarget: rawSite.cnameTarget ?? null,
        }
      : undefined,
  };
}
