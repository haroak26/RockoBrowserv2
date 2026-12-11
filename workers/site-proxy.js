const DEFAULT_SITE_DOMAIN = "askrocko.site";
const DEFAULT_SITE_ORIGIN = "https://waitimo-site.pages.dev";
const DEFAULT_CANONICAL_ORIGIN = "https://askrocko.com";
const RESERVED_SLUGS = new Set([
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

function workspaceSlugFromHost(hostname, siteDomain) {
  const host = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  const domain = String(siteDomain || DEFAULT_SITE_DOMAIN).trim().toLowerCase().replace(/\.$/, "");
  if (!host || !domain || host === domain || !host.endsWith(`.${domain}`)) return null;
  const slug = host.slice(0, -(domain.length + 1));
  if (!slug || slug.includes(".")) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) return null;
  if (RESERVED_SLUGS.has(slug)) return null;
  return slug;
}

/**
 * The site zone belongs to workspace subdomains and project mail, so the bare
 * domain (and www) redirect to the product instead of showing "Unknown site".
 * Returns the canonical origin for those hosts, or null for a workspace site.
 */
export function canonicalRedirect(hostname, siteDomain, canonicalOrigin) {
  const host = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  const domain = String(siteDomain || DEFAULT_SITE_DOMAIN).trim().toLowerCase().replace(/\.$/, "");
  const canonical = String(canonicalOrigin || DEFAULT_CANONICAL_ORIGIN).trim().replace(/\/+$/, "");
  if (!host || !domain || (host !== domain && host !== `www.${domain}`)) return null;
  try {
    if (new URL(canonical).hostname === host) return null;
  } catch {
    return null;
  }
  return canonical;
}

/**
 * Front door for `<workspace>.askrocko.site`.
 *
 * Cloudflare Pages cannot attach wildcard custom domains, so this Worker owns
 * the wildcard route and proxies to the `waitimo-site` Pages project. The
 * browser keeps the workspace hostname; forwarding the original host in
 * `X-Forwarded-Host` lets the API build links that stay on the workspace site.
 *
 * The bare site domain is not a workspace site: it (and www) 301s to the
 * canonical product origin so only real subdomains reach the proxy.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const siteDomain = (env.SITE_DOMAIN || DEFAULT_SITE_DOMAIN).toLowerCase();
    const canonical = canonicalRedirect(
      url.hostname,
      siteDomain,
      env.CANONICAL_ORIGIN || DEFAULT_CANONICAL_ORIGIN,
    );
    if (canonical) {
      return Response.redirect(`${canonical}${url.pathname}${url.search}`, 301);
    }
    const workspaceSlug = workspaceSlugFromHost(url.hostname, siteDomain);
    if (!workspaceSlug) {
      return new Response("Unknown site", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const origin = (env.SITE_ORIGIN || DEFAULT_SITE_ORIGIN).trim().replace(/\/+$/, "");
    let target;
    try {
      target = new URL(url.pathname + url.search, origin);
    } catch {
      return new Response("Site is not configured", {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const headers = new Headers(request.headers);
    headers.set("x-forwarded-host", url.hostname);
    headers.set("x-forwarded-proto", url.protocol.replace(":", ""));
    headers.delete("host");

    const init = {
      method: request.method,
      headers,
      redirect: "manual",
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      const body = await request.arrayBuffer();
      if (body.byteLength > 0) init.body = body;
    }

    return fetch(target.toString(), init);
  },
};
