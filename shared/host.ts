/**
 * Host classification shared by the app bundle, the tenant bundle, the server
 * and the Cloudflare Pages Functions. Keep this module dependency-free: the
 * Pages Functions runtime and the browser both import it.
 */

/** Dedicated host for the standalone auth and onboarding Pages project. */
export const AUTH_HOST = "auth.askrocko.com" as const;

/** Canonical public origin for the app (marketing, dashboard, admin). */
export const APP_ORIGIN = "https://askrocko.com" as const;

/** Canonical public origin for auth and onboarding. */
export const AUTH_ORIGIN = `https://${AUTH_HOST}` as const;

/** Canonical host for the standalone WaitBase Pages project. */
export const STACK_HOST = "devbase.askrocko.com" as const;

/** Previous Stack host, kept for old links while DNS drains. */
export const LEGACY_STACK_HOST = "stack.askrocko.com" as const;

/** Previous standalone host, kept alive while links and DNS move over. */
export const LEGACY_WAITLINE_HOST = "waitline.askrocko.com" as const;

/** Original standalone host, kept alive while old links drain. */
export const LEGACY_LAUNCHBOARD_HOST = "launchboard.askrocko.com" as const;

/** Hosts owned by the Rocko app. Customer domains must never be listed. */
export const DEFAULT_APP_HOSTS = [
  "askrocko.com",
  "www.askrocko.com",
  AUTH_HOST,
  STACK_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  LEGACY_LAUNCHBOARD_HOST,
] as const;

/** App hosts that 301 to the canonical origin (`askrocko.com`). */
export const DEFAULT_REDIRECT_APP_HOSTS = ["www.askrocko.com"] as const;

/**
 * Every workspace gets a free public site at `<workspace-slug>.askrocko.site`.
 * These hosts are served by the tenant bundle, never by the app bundle.
 */
export const DEFAULT_SITE_DOMAIN = "askrocko.site" as const;

/** DNS labels the platform keeps for itself instead of a workspace site. */
const RESERVED_SITE_SLUGS = new Set([
  "www",
  "app",
  "api",
  "admin",
  "assets",
  "cdn",
  "docs",
  "mail",
  "status",
  "support",
]);

/** Local development hosts are always treated as app hosts. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Ephemeral preview hosts used while developing; never production origins. */
const DEVELOPMENT_HOST_SUFFIXES = [".replit.dev", ".replit.app", ".repl.co"];

/** Strips protocol, path, port and a trailing dot from a host-like value. */
export function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

const CUSTOM_HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Accepts only a bare, valid public hostname. Config values are mirrored into
 * browser redirects, so schemes, paths and lookalike host fragments are dropped.
 */
export function normalizeCustomHostname(value: unknown): string {
  const host = normalizeHost(String(value ?? ""));
  return CUSTOM_HOSTNAME_PATTERN.test(host) ? host : "";
}

/** Parses a comma-separated APP_HOSTS value, falling back to the defaults. */
export function parseAppHosts(raw: string | null | undefined): string[] {
  const hosts = (raw ?? "")
    .split(",")
    .map((host) => normalizeHost(host))
    .filter(Boolean);
  return hosts.length ? hosts : [...DEFAULT_APP_HOSTS];
}

export function isLocalhost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  return LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
}

/**
 * True for localhost and ephemeral Replit/Repl preview hosts. These must keep
 * auth and app navigation on the current origin instead of bouncing to the
 * production auth host while someone is developing.
 */
export function isDevelopmentHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return false;
  return (
    isLocalhost(host) ||
    DEVELOPMENT_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

/** Parses a comma-separated REDIRECT_HOSTS value, falling back to the defaults. */
export function parseRedirectHosts(raw: string | null | undefined): string[] {
  const hosts = (raw ?? "")
    .split(",")
    .map((host) => normalizeHost(host))
    .filter(Boolean);
  return hosts.length ? hosts : [...DEFAULT_REDIRECT_APP_HOSTS];
}

/** True for localhost and the configured app hosts (exact match). */
export function isAppHost(hostname: string, appHosts: readonly string[] = DEFAULT_APP_HOSTS): boolean {
  const host = normalizeHost(hostname);
  if (!host || isLocalhost(host)) return true;
  return appHosts.some((appHost) => host === appHost);
}

/** True for an app hostname that should permanently redirect to the canonical domain. */
export function isRedirectAppHost(
  hostname: string,
  redirectHosts: readonly string[] = DEFAULT_REDIRECT_APP_HOSTS,
): boolean {
  const host = normalizeHost(hostname);
  if (!host || isLocalhost(host)) return false;
  return redirectHosts.some((redirectHost) => host === redirectHost);
}

/** Cloudflare Pages preview/deployment hosts (*.pages.dev). */
export function isPagesDevHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  return host === "pages.dev" || host.endsWith(".pages.dev");
}

/**
 * Connected custom domains use a fixed subdomain label so public pages have a
 * predictable address: `join.<domain>` and `community.<domain>`. Owners
 * choose the domain they own, never the label.
 */
export const CUSTOM_DOMAIN_SUBDOMAIN_LABELS = {
  waitlist: "join",
  community: "community",
} as const;

export type CustomDomainPresetTarget = keyof typeof CUSTOM_DOMAIN_SUBDOMAIN_LABELS;

/** Earlier preset labels still resolve so pasted URLs normalise to the new one. */
const LEGACY_SUBDOMAIN_LABELS: Record<string, readonly string[]> = {
  waitlist: ["waitlist"],
};

/** The fixed subdomain label for a page type, or null when it has none. */
export function customDomainSubdomainLabel(targetType: string): string | null {
  return (
    (CUSTOM_DOMAIN_SUBDOMAIN_LABELS as Record<string, string | undefined>)[targetType] ?? null
  );
}

/** Strips the fixed label so the UI can show only the owner's domain. */
export function customDomainBaseDomain(targetType: string, value: string): string {
  const label = customDomainSubdomainLabel(targetType);
  const host = normalizeHost(value);
  if (!label || !host) return host;
  const labels = [label, ...(LEGACY_SUBDOMAIN_LABELS[targetType] ?? [])];
  const match = labels.find((candidate) => host.startsWith(`${candidate}.`));
  return match ? host.slice(match.length + 1) : host;
}

/**
 * Builds the hostname for a connected page. The label always stays the preset
 * for the target, even when the owner pastes a different subdomain.
 */
export function customDomainHostname(targetType: string, value: string): string {
  const label = customDomainSubdomainLabel(targetType);
  const base = customDomainBaseDomain(targetType, value);
  if (!label) return base;
  return base ? `${label}.${base}` : "";
}

/** Platform brand domains whose subdomains may serve public pages. */
export const CONNECTABLE_PLATFORM_DOMAINS = ["askrocko.com"] as const;

/** The platform brand domain a host is a subdomain of, or null. */
export function platformCustomDomain(hostname: string): string | null {
  const host = normalizeHost(hostname);
  if (!host) return null;
  return (
    CONNECTABLE_PLATFORM_DOMAINS.find(
      (domain) => host !== domain && host.endsWith(`.${domain}`),
    ) ?? null
  );
}

/**
 * Platform hosts are reserved: only the operator, allowlisted accounts, or a
 * verified account on the brand domain can attach one. App hosts such as
 * `www.askrocko.com` are never connectable.
 */
export function canClaimPlatformCustomDomain(input: {
  hostname: string;
  email: string;
  emailVerified: boolean;
  isAdmin?: boolean;
  allowlist?: readonly string[];
}): boolean {
  const host = normalizeHost(input.hostname);
  const domain = platformCustomDomain(host);
  if (!domain) return false;
  if (isAppHost(host)) return false;
  if (isReservedSiteSlug(host.slice(0, -(domain.length + 1)))) return false;
  const email = input.email.trim().toLowerCase();
  if (input.isAdmin) return true;
  if (input.allowlist?.includes(email)) return true;
  return input.emailVerified && email.endsWith(`@${domain}`);
}

/** The public hostname for a workspace's free Rocko site. */
export function workspaceSiteHostname(
  workspaceSlug: string,
  siteDomain: string = DEFAULT_SITE_DOMAIN,
): string {
  return `${workspaceSlug.trim().toLowerCase()}.${normalizeHost(siteDomain)}`;
}

/**
 * Extracts the workspace slug from `<slug>.askrocko.site`. Returns null for the
 * bare site domain, deeper subdomains and reserved platform labels.
 */
export function workspaceSlugFromSiteHost(
  hostname: string,
  siteDomain: string = DEFAULT_SITE_DOMAIN,
): string | null {
  const host = normalizeHost(hostname);
  const domain = normalizeHost(siteDomain);
  if (!host || !domain || host === domain || !host.endsWith(`.${domain}`)) return null;
  const slug = host.slice(0, -(domain.length + 1));
  if (!slug || slug.includes(".")) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) return null;
  if (RESERVED_SITE_SLUGS.has(slug)) return null;
  return slug;
}

/** True for a workspace site host (`<slug>.askrocko.site`). */
export function isWorkspaceSiteHost(
  hostname: string,
  siteDomain: string = DEFAULT_SITE_DOMAIN,
): boolean {
  return workspaceSlugFromSiteHost(hostname, siteDomain) !== null;
}

/** Reserved labels that can never be used as a workspace site subdomain. */
export function isReservedSiteSlug(slug: string): boolean {
  return RESERVED_SITE_SLUGS.has(slug.trim().toLowerCase());
}

/**
 * True when the browser is on infrastructure the app owns: an app host, a
 * local dev host, or a Cloudflare Pages preview. Anything else is a customer
 * custom domain (or an unknown host) and must be served by the tenant bundle.
 */
export function isAppOwnedHost(
  hostname: string,
  appHosts: readonly string[] = DEFAULT_APP_HOSTS,
): boolean {
  return isAppHost(hostname, appHosts) || isPagesDevHost(hostname);
}
