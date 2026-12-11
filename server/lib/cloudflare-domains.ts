import type { CustomDomainStatus } from "@shared/schema";
import { DEFAULT_SITE_DOMAIN } from "@shared/host";

/**
 * Thin client for the Cloudflare Pages custom-domains API.
 *
 * Customer domains are provisioned on the dedicated `waitimo-custom-domain`
 * Pages project, which serves the tenant-only bundle (never the app). Free
 * workspace sites use the separate `waitimo-site` project behind a wildcard
 * (*.askrocko.site) front door. Creating a domain here provisions routing and
 * TLS for that project; DNS is still owned by the customer (they point a CNAME
 * at the workspace, or a TXT record for apex domains). Everything degrades to
 * a clear error when the Cloudflare credentials are missing — no fake
 * "connected" states.
 */

const API_BASE = "https://api.cloudflare.com/client/v4";
const DEFAULT_APP_PROJECT = "waitimo";
const DEFAULT_TENANT_PROJECT = "waitimo-custom-domain";
const LEGACY_TENANT_PROJECTS = ["waitimo-tenant"];
const DEFAULT_SITE_PROJECT = "waitimo-site";
const DEFAULT_CUSTOM_DOMAIN_CNAME_TARGET = "cname.askrocko.com";

type PagesProjectPayload = {
  name?: string;
  deployment_configs?: {
    production?: { env_vars?: Record<string, { value?: string } | undefined> };
  } | null;
};

let tenantProjectOverride: { configured: string; project: string } | null = null;

/**
 * Accepts a dashboard copy/paste ("waitimo-custom-domain",
 * "waitimo-custom-domain.pages.dev", stray quotes or whitespace) and returns
 * the project name Cloudflare expects.
 */
function normalizeProjectName(raw: string | null | undefined): string {
  let value = (raw ?? "").trim().replace(/^["']|["']$/g, "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      value = url.hostname;
      if (!/\.pages\.dev$/i.test(value)) {
        value = url.pathname.split("/").filter(Boolean).pop() ?? "";
      }
    } catch {
      return "";
    }
  }
  return value.replace(/\/+$/, "").replace(/\.pages\.dev$/i, "").trim();
}

type CloudflareEnvelope<T> = {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T | null;
};

export type CloudflareDomain = {
  hostname: string;
  status: CustomDomainStatus;
  cnameTarget: string;
  verificationName: string | null;
  verificationValue: string | null;
  errorMessage: string | null;
};

type PagesDomainPayload = {
  name?: string;
  status?: string;
  validation_data?: {
    status?: string;
    method?: string;
    txt_name?: string;
    txt_value?: string;
  } | null;
  verification_data?: { status?: string; method?: string } | null;
};

/** The Pages project that serves the app itself (askrocko.com and previews). */
export function appPagesProject(): string {
  return (
    normalizeProjectName(process.env.CLOUDFLARE_APP_PAGES_PROJECT) ||
    normalizeProjectName(process.env.CLOUDFLARE_PAGES_PROJECT) ||
    DEFAULT_APP_PROJECT
  );
}

/** The Pages project that serves customer custom domains. */
export function tenantPagesProject(): string {
  return normalizeProjectName(process.env.CLOUDFLARE_TENANT_PAGES_PROJECT) || DEFAULT_TENANT_PROJECT;
}

/** The Pages project that serves free `<workspace>.askrocko.site` pages. */
export function sitePagesProject(): string {
  return normalizeProjectName(process.env.CLOUDFLARE_SITE_PAGES_PROJECT) || DEFAULT_SITE_PROJECT;
}

/** The wildcard domain workspace sites live under. */
export function workspaceSiteDomain(): string {
  return (process.env.WORKSPACE_SITE_DOMAIN || DEFAULT_SITE_DOMAIN).trim().toLowerCase();
}

/** DNS record value customers must point their domain at. */
export function customDomainCnameTarget(): string {
  return process.env.CUSTOM_DOMAIN_CNAME_TARGET || DEFAULT_CUSTOM_DOMAIN_CNAME_TARGET;
}

/** Pages target the wildcard front door proxies workspace sites to. */
export function workspaceSiteCnameTarget(): string {
  return process.env.WORKSPACE_SITE_CNAME_TARGET || `${sitePagesProject()}.pages.dev`;
}

function config() {
  return {
    token: (process.env.CLOUDFLARE_API_TOKEN ?? "").trim(),
    accountId: (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim(),
  };
}

export function customDomainsConfigured(): boolean {
  const { token, accountId } = config();
  return Boolean(token && accountId);
}

function mapStatus(raw: string | null | undefined): CustomDomainStatus {
  if (raw === "active") return "active";
  if (raw === "error" || raw === "blocked" || raw === "deactivated") return "error";
  return "pending";
}

function toDomain(hostname: string, raw: PagesDomainPayload | null): CloudflareDomain {
  const status = mapStatus(raw?.status ?? raw?.validation_data?.status ?? raw?.verification_data?.status);
  return {
    hostname,
    status,
    cnameTarget: customDomainCnameTarget(),
    verificationName: raw?.validation_data?.txt_name ?? null,
    verificationValue: raw?.validation_data?.txt_value ?? null,
    errorMessage: status === "error" ? "Cloudflare could not activate this domain" : null,
  };
}

async function cfFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; result: T | null } | { ok: false; status: number; error: string }> {
  const { token } = config();
  if (!token) return { ok: false, status: 0, error: "Custom domains are not configured" };
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const body = (await res.json().catch(() => null)) as CloudflareEnvelope<T> | null;
    if (!res.ok || !body?.success) {
      return {
        ok: false,
        status: res.status,
        error: body?.errors?.[0]?.message || `Cloudflare request failed (${res.status})`,
      };
    }
    return { ok: true, result: body.result };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : "Cloudflare request failed" };
  }
}

function isMissingProjectError(res: { ok: false; error: string }): boolean {
  return /project not found|does not match any of your existing projects/i.test(res.error);
}

function currentTenantProject(): string {
  const configured = tenantPagesProject();
  return tenantProjectOverride?.configured === configured
    ? tenantProjectOverride.project
    : configured;
}

/** Remembers a working project so later calls skip the failed candidates. */
function rememberTenantProject(project: string): void {
  const configured = tenantPagesProject();
  tenantProjectOverride = project === configured ? null : { configured, project };
}

/**
 * Tenant project names to try directly, most specific first.
 *
 * Deliberately never filters out a name because it matches the app/site
 * project. Operators have configured `CLOUDFLARE_PAGES_PROJECT` (the legacy
 * app-project alias) as the custom-domain project, and blocking it made the
 * API report "custom-domain project not found" even though the project
 * existed. The explicitly configured tenant project always wins.
 */
function tenantProjectCandidates(): string[] {
  const candidates = [
    currentTenantProject(),
    tenantPagesProject(),
    DEFAULT_TENANT_PROJECT,
    ...LEGACY_TENANT_PROJECTS,
  ];
  return [...new Set(candidates.map(normalizeProjectName).filter(Boolean))];
}

async function resolveTenantProject(exclude: string, retryExclude = false): Promise<string | null> {
  const { accountId } = config();
  const res = await cfFetch<PagesProjectPayload[]>(
    `/accounts/${accountId}/pages/projects?per_page=100`,
  );
  if (!res.ok) return null;

  const projects = res.result ?? [];
  const names = new Set(projects.map((project) => project.name).filter(Boolean) as string[]);
  const explicit = [
    tenantPagesProject(),
    DEFAULT_TENANT_PROJECT,
    ...LEGACY_TENANT_PROJECTS,
  ]
    .map(normalizeProjectName)
    .filter(Boolean);
  // Retry an explicit name that just failed with "project not found"; a
  // project can be settling right after creation. Don't retry "domain not
  // found" though: the project exists and the domain is genuinely absent.
  for (const name of explicit) {
    if (names.has(name) && (name !== exclude || retryExclude)) return name;
  }

  const tenantProject = projects.find(
    (project) =>
      project.name &&
      project.name !== exclude &&
      project.name !== appPagesProject() &&
      project.name !== sitePagesProject() &&
      project.deployment_configs?.production?.env_vars?.PAGES_ROLE?.value === "tenant",
  );
  if (tenantProject?.name) return tenantProject.name;

  return (
    projects.find(
      (project) =>
        project.name &&
        project.name !== exclude &&
        project.name !== appPagesProject() &&
        project.name !== sitePagesProject() &&
        /custom-domain|tenant/i.test(project.name),
    )?.name ?? null
  );
}

type CfFailure = { ok: false; status: number; error: string };

/** A project exists but does not hold this hostname. */
function isMissingDomainError(res: CfFailure): boolean {
  return res.status === 404 && !isMissingProjectError(res);
}

function isAuthError(res: CfFailure): boolean {
  return /authentication error|unauthori[sz]ed|forbidden|permission/i.test(res.error);
}

function missingProjectError(failure: CfFailure | null): Error {
  const tried = tenantProjectCandidates();
  const projects = tried.length ? ` Tried: ${tried.join(", ")}.` : "";
  const detail = failure?.error ? ` (${failure.error})` : "";
  return new Error(
    `Cloudflare could not find the custom-domain Pages project for this account. ` +
      `Check that CLOUDFLARE_TENANT_PAGES_PROJECT, CLOUDFLARE_ACCOUNT_ID and ` +
      `CLOUDFLARE_API_TOKEN belong to the account that owns the project.${projects}${detail}`,
  );
}

function providerError(res: CfFailure): Error {
  if (isMissingProjectError(res)) return missingProjectError(res);
  if (isAuthError(res)) {
    return new Error(
      "Cloudflare rejected CLOUDFLARE_API_TOKEN. Use a token with the Pages: Edit " +
        "permission for the account that owns the custom-domain Pages project.",
    );
  }
  return new Error(res.error);
}

/**
 * Runs an operation against the configured tenant project, then the known
 * project names, then any tenant project found on the account. Cloudflare
 * reports a renamed or unavailable project as "project not found", which used
 * to surface as an opaque 502 on the app proxy.
 */
async function withTenantProject<T>(
  run: (project: string) => Promise<{ ok: true; result: T | null } | CfFailure>,
  project?: string,
  retryOnMissingDomain = false,
): Promise<{ ok: true; result: T | null } | CfFailure> {
  if (project) return run(project);

  const exclude = currentTenantProject();
  let retryExclude = false;
  let missing: CfFailure | null = null;
  for (const name of tenantProjectCandidates()) {
    const res = await run(name);
    if (res.ok) {
      rememberTenantProject(name);
      return res;
    }
    if (name === exclude) {
      retryExclude = isMissingProjectError(res);
    }
    if (!isMissingProjectError(res) && !(retryOnMissingDomain && isMissingDomainError(res))) {
      return res;
    }
    missing = missing ?? res;
  }

  const fallback = await resolveTenantProject(exclude, retryExclude);
  if (fallback) {
    const res = await run(fallback);
    if (res.ok) {
      rememberTenantProject(fallback);
      return res;
    }
    return res;
  }

  return missing ?? { ok: false, status: 0, error: "Cloudflare Pages project not found" };
}

export async function addCustomDomain(
  hostname: string,
  project?: string,
): Promise<CloudflareDomain> {
  const { accountId } = config();
  const res = await withTenantProject<PagesDomainPayload>(
    (target) =>
      cfFetch<PagesDomainPayload>(
        `/accounts/${accountId}/pages/projects/${target}/domains`,
        { method: "POST", body: JSON.stringify({ name: hostname }) },
      ),
    project,
  );
  if (!res.ok) {
    throw providerError(res);
  }
  return toDomain(hostname, res.result);
}

export async function getCustomDomain(
  hostname: string,
  project?: string,
): Promise<CloudflareDomain> {
  const { accountId } = config();
  const res = await withTenantProject<PagesDomainPayload>(
    (target) =>
      cfFetch<PagesDomainPayload>(
        `/accounts/${accountId}/pages/projects/${target}/domains/${encodeURIComponent(hostname)}`,
      ),
    project,
    true,
  );
  if (!res.ok) {
    throw providerError(res);
  }
  return toDomain(hostname, res.result);
}

export async function removeCustomDomain(
  hostname: string,
  project?: string,
): Promise<void> {
  const { accountId } = config();
  const res = await withTenantProject<unknown>(
    (target) =>
      cfFetch<unknown>(
        `/accounts/${accountId}/pages/projects/${target}/domains/${encodeURIComponent(hostname)}`,
        { method: "DELETE" },
      ),
    project,
    true,
  );
  // Already-gone domains are success: deletion must be retryable after a
  // partial cleanup, and the local row is removed either way.
  if (!res.ok && !isMissingProjectError(res) && res.status !== 404) throw new Error(res.error);
}
