import {
  APP_ORIGIN,
  AUTH_HOST,
  AUTH_ORIGIN,
  isAppHost,
  isLocalhost,
  isRedirectAppHost,
  normalizeHost,
  parseAppHosts,
  parseRedirectHosts,
  workspaceSiteHostname,
} from "../shared/host";
import { injectMeta } from "../shared/seo-html";
import {
  agentIndexMarkdown,
  agentManifest,
  agentMarkdownFor,
  fullAgentMarkdown,
  markdownUrlFor,
} from "../shared/agent-content";
import { changelogFeed } from "../shared/feed";
import { SITE_URL } from "../shared/seo";

interface Env {
  CANONICAL_ORIGIN?: string;
  PAGES_DEV_REDIRECT?: string;
  PAGES_DEV_HOST?: string;
  /** "tenant" on the customer-domain Pages project, "app" (default) elsewhere. */
  PAGES_ROLE?: string;
  /** Comma-separated app hosts (defaults to askrocko.com plus its redirect aliases). */
  APP_HOSTS?: string;
  /** Comma-separated app hosts that 301 to CANONICAL_ORIGIN. */
  REDIRECT_HOSTS?: string;
  /** Backend API the Pages Function proxy forwards /api/* to. */
  API_ORIGIN?: string;
  /** Origin that owns the standalone auth/onboarding bundle. */
  AUTH_ORIGIN?: string;
  /** Same switch as the API's ALLOW_AUTH: "disabled" closes the credential flow. */
  ALLOW_AUTH?: string;
  /** Optional note the client shows on /auth/unavailable while auth is closed. */
  AUTH_ACCESS_REASON?: string;
}

interface EventContext {
  request: Request;
  env: Env;
  next: (input?: Request | string) => Promise<Response>;
}

const DEFAULT_CANONICAL_ORIGIN = "https://askrocko.com";
const DEFAULT_PAGES_DEV_HOST = "rocko.pages.dev";
/** Machine-readable preference for search, agent input and training. */
const CONTENT_SIGNAL = "search=yes, ai-train=yes, ai-input=yes, use=reference";

/**
 * The auth host only needs the credential flow and first-workspace onboarding.
 * Everything else (dashboard, billing, uploads, member/community APIs) stays on
 * the app domain, so a compromised auth page has a much smaller API surface.
 */
const AUTH_API_ALLOWLIST: RegExp[] = [
  /^\/api\/auth(?:\/|$)/,
  /^\/api\/config$/,
  /^\/api\/csrf$/,
  /^\/api\/health$/,
  /^\/api\/me$/,
  /^\/api\/onboarding(?:\/|$)/,
  /^\/api\/projects\/autofill$/,
  /^\/api\/objects\//,
];

const AUTH_SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

const AUTH_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

function isAuthApiAllowed(pathname: string): boolean {
  return AUTH_API_ALLOWLIST.some((pattern) => pattern.test(pathname));
}

/** Values that close the credential flow; mirrors server/auth-gate.ts. */
const AUTH_DISABLED_VALUES = new Set(["disabled", "false", "0", "off", "no"]);

/**
 * Edge copy of the API's ALLOW_AUTH, so a Pages environment variable can close
 * the credential flow without a Render deploy. Unknown values mean enabled.
 */
export function isAuthDisabled(env: { ALLOW_AUTH?: string }): boolean {
  const raw = (env.ALLOW_AUTH ?? "enabled").trim().toLowerCase();
  return AUTH_DISABLED_VALUES.has(raw);
}

/**
 * Credential endpoints blocked while auth is closed. Logout and the status
 * probe stay reachable so an existing session can always sign out.
 */
const BLOCKED_AUTH_API: RegExp[] = [
  /^\/api\/auth\/(?!v2\/logout$|v2\/status$)/,
  /^\/api\/me\/(?:verify-email|verify-email-change|resend-verification|2fa|switch)(?:\/|$)/,
];

function isBlockedAuthApi(pathname: string): boolean {
  return BLOCKED_AUTH_API.some((pattern) => pattern.test(pathname));
}

/** Browser auth routes, including the community member sign-in pages. */
function isAuthPage(pathname: string): boolean {
  if (pathname === "/auth/unavailable" || pathname.startsWith("/auth/unavailable/")) {
    return false;
  }
  return (
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    /^\/[^/]+\/c\/[^/]+\/auth\/?$/.test(pathname) ||
    /^\/c\/[^/]+\/auth\/?$/.test(pathname) ||
    /^\/(?:member\/portal\/(?:auth|login)|portal\/login|community\/auth)\/?$/.test(pathname)
  );
}

/**
 * Signed-in app areas. Marketing, docs and public workspace pages stay up
 * while auth is closed, but the product shell cannot be entered.
 */
const APP_ENTRY_PREFIXES = ["/workspaces", "/account", "/onboarding", "/team", "/private", "/boards"];

function isAppEntry(pathname: string): boolean {
  return APP_ENTRY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function authDisabledRedirect(): Response {
  return new Response(null, {
    status: 302,
    headers: { location: "/auth/unavailable", "cache-control": "no-store" },
  });
}

function authDisabledApiResponse(): Response {
  return new Response(JSON.stringify({ message: "Authentication is currently unavailable." }), {
    status: 403,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * The SPA reads /api/config to decide whether to show sign-in CTAs. When the
 * edge closes auth, force the public config to match so marketing pages swap to
 * "Auth Unavailable" even if the Render API still allows auth.
 */
async function withAuthConfig(context: EventContext): Promise<Response> {
  if (!isAuthDisabled(context.env)) return context.next();
  const response = await context.next();
  const contentType = response.headers.get("content-type") ?? "";
  const data =
    response.ok && contentType.toLowerCase().includes("application/json")
      ? ((await response.json().catch(() => null)) as Record<string, unknown> | null)
      : null;
  const reason = (context.env.AUTH_ACCESS_REASON ?? "").trim().slice(0, 280);
  const headers = new Headers(response.ok ? response.headers : undefined);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("etag");
  return new Response(
    JSON.stringify({
      ...(data && typeof data === "object" ? data : {}),
      authEnabled: false,
      authAccessReason:
        reason ||
        (typeof data?.authAccessReason === "string" ? data.authAccessReason : null),
    }),
    {
      status: 200,
      statusText: response.statusText,
      headers,
    },
  );
}

/**
 * Public + member endpoints the tenant bundle may call. Everything else
 * (product auth, owner APIs, billing, staff, uploads) is unavailable on
 * customer domains, so no app session can be created against a white-label
 * origin even if the app bundle were ever served there.
 */
const TENANT_API_ALLOWLIST: RegExp[] = [
  /^\/api\/public\//,
  /^\/api\/config$/,
  // Member sign-in mints the XSRF cookie before the first unsafe request.
  /^\/api\/csrf$/,
  // Public images (logos, avatars) rendered by <img> tags.
  /^\/api\/objects\//,
  /^\/api\/communities\/(?!mine(?:\/|$)|slug-available(?:\/|$))[^/]+(?:\/(?:access|branding|my-groups|my-posts|posts|attachments|member(?:\/.*)?))?$/,
  /^\/api\/communities\/(?!mine(?:\/|$)|slug-available(?:\/|$))[^/]+\/posts\/[^/]+\/comments$/,
  /^\/api\/community-groups(?:\/|$)/,
  /^\/api\/community-group-posts(?:\/|$)/,
];

export function isTenantApiAllowed(pathname: string): boolean {
  return TENANT_API_ALLOWLIST.some((pattern) => pattern.test(pathname));
}

function jsonNotFound(): Response {
  return new Response(JSON.stringify({ message: "Not found" }), {
    status: 404,
    headers: { "content-type": "application/json" },
  });
}

/** App-host public URLs that may have a canonical custom domain. */
const CANONICAL_PATH_RE = /^\/([^/]+)\/(w|c)\/([^/]+)(\/confirmed)?\/?$/;
/** Seconds a slug → hostname hit is cached at the edge. */
const CANONICAL_CACHE_SECONDS = 60;
/** Most public pages have no domain; cache those misses longer to skip the lookup. */
const CANONICAL_MISS_CACHE_SECONDS = 300;

function edgeCache(): Cache | undefined {
  try {
    return typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolves the custom hostname for a public waitlist/community slug through the
 * API, caching both hits and misses at the edge. Cached misses keep app-host
 * public pages from paying an upstream lookup on every visit.
 */
async function canonicalHostname(
  request: Request,
  env: Env,
  type: "waitlist" | "community",
  workspaceSlug: string,
  slug: string,
): Promise<string | null> {
  const origin = (env.API_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (!origin) return null;

  const cache = edgeCache();
  const key = new URL(request.url);
  key.pathname = `/_waitimo/canonical/${encodeURIComponent(workspaceSlug)}/${type}/${encodeURIComponent(slug)}`;
  key.search = "";

  if (cache) {
    const hit = await cache.match(key.toString()).catch(() => undefined);
    if (hit) {
      const data = (await hit.json().catch(() => null)) as { hostname?: unknown } | null;
      return typeof data?.hostname === "string" && data.hostname ? data.hostname : null;
    }
  }

  let hostname: string | null = null;
  try {
    const res = await fetch(
      `${origin}/api/public/domain/canonical?type=${type}&workspace=${encodeURIComponent(workspaceSlug)}&slug=${encodeURIComponent(slug)}`,
    );
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { hostname?: unknown } | null;
      if (typeof data?.hostname === "string" && data.hostname) hostname = data.hostname;
    }
  } catch {
    hostname = null;
  }

  if (cache) {
    const ttl = hostname ? CANONICAL_CACHE_SECONDS : CANONICAL_MISS_CACHE_SECONDS;
    await cache
      .put(
        key.toString(),
        new Response(JSON.stringify({ hostname }), {
          headers: {
            "content-type": "application/json",
            "cache-control": `public, max-age=${ttl}`,
          },
        }),
      )
      .catch(() => undefined);
  }
  return hostname;
}

/**
 * Host separation between the app and customer domains.
 *
 * - App project: `*.pages.dev` hosts are 301'd to the canonical domain, as
 *   before. The full /api proxy stays available.
 * - Tenant project (`PAGES_ROLE=tenant`): customer domains are served by a
 *   tenant-only bundle; its API surface is default-deny with the public/member
 *   allowlist above.
 *
 * Role detection fails closed: a request on any host the app does not own is
 * treated as tenant traffic even if `PAGES_ROLE` is missing, so a
 * misconfigured project can never expose product auth on a customer domain.
 */
export async function onRequest(context: EventContext): Promise<Response> {
  const url = new URL(context.request.url);
  const onAuthHost = normalizeHost(url.hostname) === AUTH_HOST;
  if (onAuthHost) return handleAuthHost(context, url);

  const pagesDevHost = (context.env.PAGES_DEV_HOST ?? DEFAULT_PAGES_DEV_HOST).toLowerCase();
  const isPagesDevHost =
    url.hostname === pagesDevHost || url.hostname.endsWith(`.${pagesDevHost}`);
  const onAppProjectHost =
    isAppHost(url.hostname, parseAppHosts(context.env.APP_HOSTS)) || isPagesDevHost;
  const isTenantRole = context.env.PAGES_ROLE === "tenant" || !onAppProjectHost;

  if (isTenantRole) {
    if (url.pathname.startsWith("/api/") && !isTenantApiAllowed(url.pathname)) {
      return jsonNotFound();
    }
    return serveAppShell(context, url);
  }

  // ALLOW_AUTH on the Pages project closes the credential flow at the edge.
  // Marketing and public pages keep working; auth pages send visitors to the
  // client's /auth/unavailable screen and auth API calls return 403.
  if (isAuthDisabled(context.env)) {
    if (isBlockedAuthApi(url.pathname)) return authDisabledApiResponse();
    if (url.pathname === "/api/config") return withAuthConfig(context);
    // Serve the unavailable screen from the app origin so closing auth does not
    // depend on the separate auth project carrying the same variable.
    if (url.pathname === "/auth/unavailable" || url.pathname.startsWith("/auth/unavailable/")) {
      return serveAppShell(context, url);
    }
    if (isAuthPage(url.pathname) || isAppEntry(url.pathname)) return authDisabledRedirect();
  }

  // Auth pages live on their own Pages project. Send app-host links there at
  // the edge so old bookmarks, emailed reset links and ProtectedRoute redirects
  // never download the full app just to bounce to auth.askrocko.com.
  const authOrigin = (context.env.AUTH_ORIGIN ?? AUTH_ORIGIN).replace(/\/+$/, "");
  if (
    !isLocalhost(url.hostname) &&
    !isPagesDevHost &&
    (url.pathname === "/auth" || url.pathname.startsWith("/auth/"))
  ) {
    return Response.redirect(`${authOrigin}${url.pathname}${url.search}`, 302);
  }

  // Production pages.dev URLs are infrastructure, not public product pages.
  // Return an error instead of exposing the app or redirecting to the brand.
  // Set PAGES_DEV_REDIRECT=off while testing a preview deployment directly.
  if (isPagesDevHost) {
    if (context.env.PAGES_DEV_REDIRECT === "off") return serveAppShell(context, url, true);
    return new Response("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  // Alternate app domains (askrocko.co.uk, www) permanently redirect to the
  // canonical origin, preserving the path, query and fragments client-side.
  if (isRedirectAppHost(url.hostname, parseRedirectHosts(context.env.REDIRECT_HOSTS))) {
    const canonical = (context.env.CANONICAL_ORIGIN ?? DEFAULT_CANONICAL_ORIGIN).replace(/\/+$/, "");
    const canonicalHost = normalizeHost(canonical);
    if (canonicalHost !== normalizeHost(url.hostname)) {
      return Response.redirect(`${canonical}${url.pathname}${url.search}`, 301);
    }
  }

  // A connected custom domain is canonical for its public page. Redirect at the
  // edge so visitors never download the app bundle just to bounce to the tenant
  // bundle. Failures fall through to the SPA, which still redirects client-side.
  if (context.request.method === "GET" || context.request.method === "HEAD") {
    const match = CANONICAL_PATH_RE.exec(url.pathname);
    if (match) {
      const type = match[2] === "w" ? "waitlist" : "community";
      let workspaceSlug = match[1];
      let slug = match[3];
      const confirmed = Boolean(match[4]);
      try {
        workspaceSlug = decodeURIComponent(workspaceSlug);
        slug = decodeURIComponent(slug);
      } catch {
        /* Keep the raw segments — a malformed escape simply won't resolve. */
      }
      const hostname = await canonicalHostname(
        context.request,
        context.env,
        type,
        workspaceSlug,
        slug,
      );
      // A connected custom domain wins; otherwise the workspace's free site is
      // canonical. Either way the workspace slug leaves the public path.
      const targetHost = hostname ?? (workspaceSlug ? workspaceSiteHostname(workspaceSlug) : null);
      if (targetHost && targetHost !== url.hostname.toLowerCase()) {
        // Temporary: domains can be disconnected or swapped, so browsers must
        // not pin the redirect.
        const tenantPath =
          type === "community"
            ? `/c/${encodeURIComponent(slug)}`
            : confirmed
              ? `/w/${encodeURIComponent(slug)}/confirmed`
              : `/w/${encodeURIComponent(slug)}`;
        return Response.redirect(`https://${targetHost}${tenantPath}${url.search}`, 302);
      }
    }
  }

  const agentResponse = await agentResponseFor(context, url);
  if (agentResponse) return agentResponse;

  return serveAppShell(context, url, true);
}

/**
 * Markdown content negotiation and machine-readable files for AI agents.
 * Plain HTML pages return Markdown when the request asks for
 * `text/markdown`; `.md` URLs always return Markdown. `llms-full.txt` and
 * `agent.json` are served here too, so they exist even if the build did not
 * emit a static copy.
 */
async function agentResponseFor(
  context: EventContext,
  url: URL,
): Promise<Response | null> {
  const path = url.pathname;

  if (path === "/llms-full.txt" || path === "/.well-known/llms-full.txt") {
    return textResponse(fullAgentMarkdown(), "text/plain; charset=utf-8", {
      link: `<${SITE_URL}/llms.txt>; rel="describedby"`,
    }, context.request.method === "HEAD");
  }

  if (path === "/feed.xml") {
    return new Response(context.request.method === "HEAD" ? null : changelogFeed(), {
      status: 200,
      headers: machineHeaders("application/rss+xml; charset=utf-8", {
        link: `<${SITE_URL}/changelog>; rel="alternate"; type="text/html"`,
      }),
    });
  }

  if (path === "/agent.json" || path === "/.well-known/agent.json") {
    const json = `${JSON.stringify(agentManifest(), null, 2)}\n`;
    return jsonResponse(json, context.request.method === "HEAD");
  }

  if (path === "/.well-known/llms.txt") {
    const response = await context.next(new Request(new URL("/llms.txt", url), context.request));
    const contentType = response.headers.get("content-type") ?? "";
    const body =
      response.ok && !contentType.toLowerCase().includes("text/html")
        ? await response.text()
        : agentIndexMarkdown();
    return textResponse(body, "text/plain; charset=utf-8", {
      link: `<${SITE_URL}/llms.txt>; rel="describedby"`,
    }, context.request.method === "HEAD");
  }

  const markdownPath = path.endsWith(".md")
    ? path.slice(0, -3) === "" || path.slice(0, -3) === "/index"
      ? "/"
      : path.slice(0, -3)
    : null;
  const wantsMarkdown = acceptsMarkdown(context.request);

  if (markdownPath === null && !wantsMarkdown) return null;

  const target = markdownPath ?? path;
  const markdown = agentMarkdownFor(target);
  if (!markdown) {
    if (markdownPath === null) return null;
    return textResponse(
      `# Page not found\n\nThere is no Markdown page at ${target} on askrocko.com.\n\nSee ${SITE_URL}/llms.txt for the index.\n`,
      "text/markdown; charset=utf-8",
      {},
      context.request.method === "HEAD",
      404,
    );
  }

  return textResponse(
    markdown,
    "text/markdown; charset=utf-8",
    {
      link: `<${SITE_URL}${markdownUrlFor(target)}>; rel="alternate"; type="text/markdown", <${SITE_URL}/llms.txt>; rel="describedby"`,
    },
    context.request.method === "HEAD",
  );
}

/** Respect q-values: do not serve Markdown when the client prefers HTML. */
function acceptsMarkdown(request: Request): boolean {
  const header = request.headers.get("accept") ?? "";
  let markdown = -1;
  let html = -1;
  for (const part of header.split(",")) {
    const [rawType, ...params] = part.trim().toLowerCase().split(";");
    let q = 1;
    for (const param of params) {
      const match = param.trim().match(/^q=(0(?:\.\d+)?|1(?:\.0+)?)$/);
      if (match) q = Number(match[1]);
    }
    if (rawType === "text/markdown") markdown = Math.max(markdown, q);
    else if (rawType === "text/html" || rawType === "application/xhtml+xml") {
      html = Math.max(html, q);
    } else if (rawType === "text/*") {
      markdown = Math.max(markdown, q);
      html = Math.max(html, q);
    }
  }
  if (markdown <= 0) return false;
  if (html <= 0) return true;
  return markdown >= html;
}

function machineHeaders(contentType: string, extra: Record<string, string> = {}): Headers {
  return new Headers({
    "content-type": contentType,
    vary: "Accept",
    "content-signal": CONTENT_SIGNAL,
    "access-control-allow-origin": "*",
    "cache-control": "public, max-age=300",
    ...extra,
  });
}

function textResponse(
  body: string,
  contentType: string,
  extra: Record<string, string> = {},
  headOnly = false,
  status = 200,
): Response {
  const headers = machineHeaders(contentType, {
    "x-markdown-tokens": String(Math.ceil(body.length / 4)),
    ...extra,
  });
  return new Response(headOnly ? null : body, { status, headers });
}

function jsonResponse(body: string, headOnly = false): Response {
  return new Response(headOnly ? null : body, {
    status: 200,
    headers: machineHeaders("application/json; charset=utf-8", {
      "cache-control": "public, max-age=300",
    }),
  });
}

/**
 * Pages Functions run before the static `_redirects` fallback in some edge
 * cases, which makes a deep link return 404 until it is refreshed. Serve the
 * SPA entry point ourselves for browser navigations, never for API or asset
 * requests.
 *
 * For app hosts we also rewrite the head before it leaves the edge. The static
 * build only carries the landing page's metadata, so without this every route
 * would hand crawlers the same title and the structured data would never be
 * served at all on Cloudflare Pages.
 */
/** Adds the auth host's security headers without dropping upstream headers. */
function withAuthResponseHeaders(response: Response, html = false): Response {
  const headers = new Headers(response.headers);
  // Auth requests are same-origin; never advertise wildcard CORS here.
  headers.delete("Access-Control-Allow-Origin");
  headers.delete("Access-Control-Allow-Credentials");
  for (const [name, value] of Object.entries(AUTH_SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  if (html) {
    headers.set("Content-Security-Policy", AUTH_CSP);
    // Never let a browser or intermediary reuse an auth shell with stale
    // asset hashes or identity hints.
    headers.set("Cache-Control", "no-store");
    headers.set("Pragma", "no-cache");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function authNotFound(): Response {
  return withAuthResponseHeaders(
    new Response(JSON.stringify({ message: "Not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    }),
  );
}

/**
 * The standalone auth/onboarding origin is intentionally narrow:
 * `/auth/*`, the built assets, a noindex robots file and the small API
 * allowlist above. Everything else belongs on the app origin.
 */
async function handleAuthHost(context: EventContext, url: URL): Promise<Response> {
  const pathname = url.pathname;
  const authDisabled = isAuthDisabled(context.env);

  if (pathname.startsWith("/api/")) {
    if (authDisabled && isBlockedAuthApi(pathname)) {
      return withAuthResponseHeaders(authDisabledApiResponse());
    }
    if (!isAuthApiAllowed(pathname)) return authNotFound();
    if (pathname === "/api/config") {
      return withAuthResponseHeaders(await withAuthConfig(context));
    }
    return withAuthResponseHeaders(await context.next());
  }

  if (authDisabled) {
    const appOrigin = (context.env.CANONICAL_ORIGIN ?? APP_ORIGIN).replace(/\/+$/, "");
    if (pathname === "/auth/unavailable" || pathname.startsWith("/auth/unavailable/")) {
      const response = await serveAppShell(context, url);
      return withAuthResponseHeaders(response, true);
    }
    if (pathname === "/" || pathname.startsWith("/auth/")) {
      return withAuthResponseHeaders(
        new Response(null, {
          status: 302,
          headers: { location: `${appOrigin}/auth/unavailable`, "cache-control": "no-store" },
        }),
      );
    }
  }

  if (pathname === "/" || pathname === "/auth") {
    return withAuthResponseHeaders(
      new Response(null, {
        status: 302,
        headers: { location: "/auth/login", "cache-control": "no-store" },
      }),
    );
  }

  if (pathname.startsWith("/auth/")) {
    const response = await serveAppShell(context, url);
    return withAuthResponseHeaders(response, true);
  }

  if (
    pathname.startsWith("/assets/") ||
    pathname === "/RockoSymbol.png" ||
    pathname === "/devbase-init.js" ||
    pathname === "/robots.txt"
  ) {
    const response = await context.next();
    if (response.status === 404) return authNotFound();
    const contentType = response.headers.get("content-type") ?? "";
    // A stale asset hash must never receive the SPA shell with a 200. Doing so
    // turns a deploy into a stream of MIME/parse errors for open tabs.
    if (pathname.startsWith("/assets/") && contentType.includes("text/html")) {
      return authNotFound();
    }
    return withAuthResponseHeaders(response);
  }

  if (context.request.method !== "GET" && context.request.method !== "HEAD") {
    return authNotFound();
  }
  const appOrigin = (context.env.CANONICAL_ORIGIN ?? APP_ORIGIN).replace(/\/+$/, "");
  return withAuthResponseHeaders(
    Response.redirect(`${appOrigin}${pathname}${url.search}`, 302),
  );
}

async function serveAppShell(
  context: EventContext,
  url: URL,
  injectSeo = false,
): Promise<Response> {
  let response = await context.next();
  if (response.status === 404) {
    if (context.request.method !== "GET" && context.request.method !== "HEAD") return response;
    if (url.pathname.startsWith("/api/")) return response;
    if (!(context.request.headers.get("accept") ?? "").includes("text/html")) return response;
    response = await context.next(new Request(new URL("/index.html", url), context.request));
  }

  // HEAD has no body to rewrite, and tenant bundles own their own metadata.
  if (!injectSeo || context.request.method !== "GET") return response;
  return injectHtmlMeta(response, url);
}

/** App/auth areas whose shell must not be shared by the edge. */
const PRIVATE_SHELL_PREFIXES = [
  "/auth",
  "/api",
  "/assets",
  "/workspaces",
  "/community",
  "/account",
  "/team",
  "/private",
  "/onboarding",
];

function cacheablePublicShell(pathname: string): boolean {
  return !PRIVATE_SHELL_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Rewrite the SPA shell's title, social tags and JSON-LD for this path. */
async function injectHtmlMeta(response: Response, url: URL): Promise<Response> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/html")) return response;

  const html = await response.text();
  const injected = injectMeta(html, url.toString());
  const headers = new Headers(response.headers);
  // The body was decompressed and rewritten by text(); drop stale
  // body-specific headers and let Cloudflare set the correct length and
  // compression for the new payload. The ETag must go too, or a 304 could
  // leave a visitor with another route's title.
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("etag");
  headers.set("content-type", "text/html; charset=utf-8");
  const vary = headers.get("vary");
  headers.set("vary", vary && !/\baccept\b/i.test(vary) ? `${vary}, Accept` : "Accept");
  headers.set("content-signal", CONTENT_SIGNAL);
  headers.set("access-control-allow-origin", "*");
  // Public marketing and workspace pages are identical for every visitor.
  // Cache the rewritten shell at the edge; app/auth areas keep revalidating.
  if (cacheablePublicShell(url.pathname)) {
    headers.set("cache-control", "public, s-maxage=60, stale-while-revalidate=300");
  } else if (!headers.has("cache-control")) {
    headers.set("cache-control", "public, max-age=0, must-revalidate");
  }
  if (agentMarkdownFor(url.pathname)) {
    headers.set(
      "link",
      `<${SITE_URL}${markdownUrlFor(url.pathname)}>; rel="alternate"; type="text/markdown", <${SITE_URL}/llms.txt>; rel="describedby"`,
    );
  }
  return new Response(injected, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
