import test from "node:test";
import assert from "node:assert/strict";
import {
  canClaimPlatformCustomDomain,
  customDomainBaseDomain,
  customDomainHostname,
  customDomainSubdomainLabel,
  normalizeCustomHostname,
  isAppHost,
  isAppOwnedHost,
  isDevelopmentHost,
  isRedirectAppHost,
  isWorkspaceSiteHost,
  normalizeHost,
  parseAppHosts,
  parseRedirectHosts,
  platformCustomDomain,
  workspaceSiteHostname,
  workspaceSlugFromSiteHost,
} from "@shared/host";
import { onRequest } from "../../functions/_middleware";

function context(url: string, env: Record<string, string>, method = "GET") {
  return {
    request: new Request(url, { method }),
    env,
    next: async () => new Response("next", { status: 200 }),
  };
}

test("host classification splits app hosts from customer domains", () => {
  assert.equal(normalizeHost("HTTPS://Rocko.com:443/path"), "askrocko.com");
  assert.equal(isAppHost("askrocko.com"), true);
  assert.equal(isAppHost("www.askrocko.com"), true);
  assert.equal(isAppHost("askrocko.co.uk"), true);
  assert.equal(isAppHost("www.askrocko.co.uk"), true);
  assert.equal(isAppHost("auth.askrocko.com"), true);
  assert.equal(isAppHost("devbase.askrocko.com"), true);
  assert.equal(isAppHost("stack.askrocko.com"), true);
  assert.equal(isAppHost("waitline.askrocko.com"), true);
  assert.equal(isAppHost("launchboard.askrocko.com"), true);
  assert.equal(isAppHost("acme.com"), false);
  assert.equal(isRedirectAppHost("askrocko.co.uk"), true);
  assert.equal(isRedirectAppHost("www.askrocko.com"), true);
  assert.equal(isRedirectAppHost("askrocko.com"), false);
  assert.equal(isAppHost("localhost"), true);
  assert.equal(isAppOwnedHost("waitimo.pages.dev"), true);
  assert.equal(isAppOwnedHost("acme.com"), false);
  assert.equal(isDevelopmentHost("localhost"), true);
  assert.equal(isDevelopmentHost("acme--dev.replit.dev"), true);
  assert.equal(isDevelopmentHost("acme.repl.co"), true);
  assert.equal(isDevelopmentHost("auth.askrocko.com"), false);
  assert.deepEqual(parseAppHosts("a.com, b.com"), ["a.com", "b.com"]);
  assert.deepEqual(parseAppHosts(""), [
    "askrocko.com",
    "www.askrocko.com",
    "askrocko.co.uk",
    "www.askrocko.co.uk",
    "auth.askrocko.com",
    "devbase.askrocko.com",
    "stack.askrocko.com",
    "waitline.askrocko.com",
    "launchboard.askrocko.com",
  ]);
  assert.deepEqual(parseRedirectHosts(""), [
    "www.askrocko.com",
    "askrocko.co.uk",
    "www.askrocko.co.uk",
  ]);
});

test("workspace sites resolve <slug>.askrocko.site", () => {
  assert.equal(workspaceSiteHostname("Acme"), "acme.askrocko.site");
  assert.equal(workspaceSlugFromSiteHost("acme.askrocko.site"), "acme");
  assert.equal(workspaceSlugFromSiteHost("acme.askrocko.site."), "acme");
  assert.equal(workspaceSlugFromSiteHost("deep.acme.askrocko.site"), null);
  assert.equal(workspaceSlugFromSiteHost("askrocko.site"), null);
  assert.equal(workspaceSlugFromSiteHost("www.askrocko.site"), null);
  assert.equal(isWorkspaceSiteHost("acme.askrocko.site"), true);
  assert.equal(isWorkspaceSiteHost("acme.com"), false);
});

test("custom domains keep their preset subdomain label", () => {
  assert.equal(customDomainSubdomainLabel("waitlist"), "join");
  assert.equal(customDomainSubdomainLabel("community"), "community");
  assert.equal(customDomainSubdomainLabel("project"), null);
  assert.equal(customDomainHostname("waitlist", "acme.com"), "join.acme.com");
  assert.equal(customDomainHostname("community", "acme.com"), "community.acme.com");
  // The old waitlist label normalises to the new join label.
  assert.equal(
    customDomainHostname("waitlist", "https://waitlist.acme.com/path"),
    "join.acme.com",
  );
  assert.equal(
    customDomainHostname("community", "community.acme.com"),
    "community.acme.com",
  );
  // A different label is treated as part of the owner's domain, never honoured.
  assert.equal(
    customDomainHostname("waitlist", "community.acme.com"),
    "join.community.acme.com",
  );
  assert.equal(customDomainBaseDomain("waitlist", "join.acme.com"), "acme.com");
  assert.equal(customDomainBaseDomain("waitlist", "waitlist.acme.com"), "acme.com");
  assert.equal(customDomainHostname("project", "acme.com"), "acme.com");
  assert.equal(normalizeCustomHostname("acme.com"), "acme.com");
  assert.equal(normalizeCustomHostname("https://join.acme.com/path"), "join.acme.com");
  assert.equal(normalizeCustomHostname("evil.com/phish?x=1"), "evil.com");
  assert.equal(normalizeCustomHostname("javascript:alert(1)"), "");
  assert.equal(normalizeCustomHostname("not a host"), "");
});

test("platform subdomains are reserved for the brand account", () => {
  assert.equal(platformCustomDomain("community.askrocko.com"), "askrocko.com");
  assert.equal(platformCustomDomain("waitlist.askrocko.com"), "askrocko.com");
  assert.equal(platformCustomDomain("askrocko.com"), null);
  assert.equal(platformCustomDomain("acme.com"), null);

  const claim = (input: Partial<Parameters<typeof canClaimPlatformCustomDomain>[0]>) =>
    canClaimPlatformCustomDomain({
      hostname: "community.askrocko.com",
      email: "founder@askrocko.com",
      emailVerified: true,
      ...input,
    });

  assert.equal(claim({}), true);
  assert.equal(claim({ email: "founder@gmail.com" }), false);
  assert.equal(claim({ emailVerified: false }), false);
  assert.equal(claim({ isAdmin: true }), true);
  assert.equal(claim({ email: "founder@gmail.com", allowlist: ["founder@gmail.com"] }), true);
  // App and infrastructure hosts can never be attached, even by the brand account.
  assert.equal(claim({ hostname: "www.askrocko.com", isAdmin: true }), false);
  assert.equal(claim({ hostname: "api.askrocko.com", isAdmin: true }), false);
});

test("tenant project only proxies public/member APIs", async () => {
  const env = { PAGES_ROLE: "tenant" };

  const blockedPaths: [string, string][] = [
    ["GET", "https://acme.com/api/auth/v2/me"],
    ["POST", "https://acme.com/api/auth/v2/login"],
    ["GET", "https://acme.com/api/internal/session"],
    ["GET", "https://acme.com/api/domains"],
    ["POST", "https://acme.com/api/domains"],
    ["GET", "https://acme.com/api/projects"],
    ["GET", "https://acme.com/api/communities/mine"],
    ["GET", "https://acme.com/api/communities/slug-available"],
    ["GET", "https://acme.com/api/portal/me"],
    ["POST", "https://acme.com/api/portal/auth/login"],
    ["DELETE", "https://acme.com/api/waitlists/abc"],
    ["POST", "https://acme.com/api/billing/checkout"],
  ];
  for (const [method, url] of blockedPaths) {
    const res = await onRequest(context(url, env, method));
    assert.equal(res.status, 404, `${method} ${url} should be blocked`);
  }

  const allowedPaths: [string, string][] = [
    ["GET", "https://acme.com/api/public/domain?host=acme.com"],
    ["GET", "https://acme.com/api/public/waitlists/beta"],
    ["POST", "https://acme.com/api/public/waitlists/beta/subscribe"],
    ["POST", "https://acme.com/api/public/waitlists/unsubscribe"],
    ["GET", "https://acme.com/api/communities/acme/member"],
    ["POST", "https://acme.com/api/communities/acme/member/login"],
    ["POST", "https://acme.com/api/communities/acme/member/magic"],
    ["GET", "https://acme.com/api/communities/acme/access"],
    ["GET", "https://acme.com/api/objects/avatars/1.png"],
    ["GET", "https://acme.com/api/config"],
    ["GET", "https://acme.com/api/communities/acme"],
    ["GET", "https://acme.com/api/communities/acme/branding"],
    ["GET", "https://acme.com/api/communities/acme/posts/abc/comments"],
    ["POST", "https://acme.com/api/communities/acme/posts/abc/comments"],
  ];
  for (const [method, url] of allowedPaths) {
    const res = await onRequest(context(url, env, method));
    assert.equal(res.status, 200, `${method} ${url} should pass through`);
  }

  // Static/SPA requests pass through untouched.
  const page = await onRequest(context("https://acme.com/auth/login", env));
  assert.equal(page.status, 200);
});

test("role detection fails closed when PAGES_ROLE is missing", async () => {
  const blocked = await onRequest(context("https://acme.com/api/auth/v2/me", {}));
  assert.equal(blocked.status, 404);

  const app = await onRequest(context("https://askrocko.com/api/auth/v2/me", {}));
  assert.equal(app.status, 200);

  const tenantPreview = await onRequest(
    context("https://abc.waitimo-custom-domain.pages.dev/api/domains", {}),
  );
  assert.equal(tenantPreview.status, 404);
});

test("app project hides pages.dev and redirects alternate app domains", async () => {
  const appEnv = { PAGES_ROLE: "app", CANONICAL_ORIGIN: "https://askrocko.com" };

  const hidden = await onRequest(context("https://waitimo.pages.dev/acme/w/beta?ref=x", appEnv));
  assert.equal(hidden.status, 404);

  const redirect = await onRequest(context("https://askrocko.co.uk/acme/w/beta?ref=x", appEnv));
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("location"), "https://askrocko.com/acme/w/beta?ref=x");

  const workspaceWaitlist = await onRequest(
    context("https://askrocko.com/acme/w/beta?ref=x", appEnv),
  );
  assert.equal(workspaceWaitlist.status, 302);
  assert.equal(
    workspaceWaitlist.headers.get("location"),
    "https://acme.askrocko.site/w/beta?ref=x",
  );

  const workspaceCommunity = await onRequest(
    context("https://askrocko.com/acme/c/beta", appEnv),
  );
  assert.equal(workspaceCommunity.status, 302);
  assert.equal(
    workspaceCommunity.headers.get("location"),
    "https://acme.askrocko.site/c/beta",
  );

  const www = await onRequest(context("https://www.askrocko.com/pricing", appEnv));
  assert.equal(www.status, 301);
  assert.equal(www.headers.get("location"), "https://askrocko.com/pricing");

  const api = await onRequest(context("https://askrocko.com/api/auth/v2/me", appEnv));
  assert.equal(api.status, 200);

  const authRedirect = await onRequest(context("https://askrocko.com/auth/login?next=/home", appEnv));
  assert.equal(authRedirect.status, 302);
  assert.equal(
    authRedirect.headers.get("location"),
    "https://auth.askrocko.com/auth/login?next=/home",
  );

  const authHost = await onRequest(context("https://auth.askrocko.com/auth/login", appEnv));
  assert.equal(authHost.status, 200);
  assert.match(authHost.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(authHost.headers.get("cache-control"), "no-store");

  const authRoot = await onRequest(context("https://auth.askrocko.com/", appEnv));
  assert.equal(authRoot.status, 302);
  assert.equal(authRoot.headers.get("location"), "/auth/login");

  const authMarketing = await onRequest(context("https://auth.askrocko.com/pricing", appEnv));
  assert.equal(authMarketing.status, 302);
  assert.equal(authMarketing.headers.get("location"), "https://askrocko.com/pricing");

  const authApi = await onRequest(context("https://auth.askrocko.com/api/config", appEnv));
  assert.equal(authApi.status, 200);
  const authOwnerApi = await onRequest(context("https://auth.askrocko.com/api/projects", appEnv));
  assert.equal(authOwnerApi.status, 404);
});

test("ALLOW_AUTH=disabled closes auth at the edge", async () => {
  const env = {
    PAGES_ROLE: "app",
    CANONICAL_ORIGIN: "https://askrocko.com",
    ALLOW_AUTH: "disabled",
    AUTH_ACCESS_REASON: "Launching soon.",
  };

  const login = await onRequest(context("https://askrocko.com/auth/login", env));
  assert.equal(login.status, 302);
  assert.equal(login.headers.get("location"), "/auth/unavailable");

  const signup = await onRequest(context("https://askrocko.com/auth/signup", env));
  assert.equal(signup.status, 302);
  assert.equal(signup.headers.get("location"), "/auth/unavailable");

  const memberAuth = await onRequest(context("https://askrocko.com/acme/c/beta/auth", env));
  assert.equal(memberAuth.status, 302);
  assert.equal(memberAuth.headers.get("location"), "/auth/unavailable");

  const signupApi = await onRequest(
    context("https://askrocko.com/api/auth/v2/signup", env, "POST"),
  );
  assert.equal(signupApi.status, 403);

  // Existing sessions can always sign out and probe their state.
  const logout = await onRequest(
    context("https://askrocko.com/api/auth/v2/logout", env, "POST"),
  );
  assert.equal(logout.status, 200);
  const status = await onRequest(context("https://askrocko.com/api/auth/v2/status", env));
  assert.equal(status.status, 200);

  const unavailable = await onRequest(context("https://askrocko.com/auth/unavailable", env));
  assert.equal(unavailable.status, 200);

  const appEntry = await onRequest(context("https://askrocko.com/workspaces/home", env));
  assert.equal(appEntry.status, 302);
  assert.equal(appEntry.headers.get("location"), "/auth/unavailable");

  const marketing = await onRequest(context("https://askrocko.com/pricing", env));
  assert.equal(marketing.status, 200);
  const docs = await onRequest(context("https://askrocko.com/docs", env));
  assert.equal(docs.status, 200);
});

test("disabled auth rewrites /api/config for the client", async () => {
  const response = await onRequest({
    request: new Request("https://askrocko.com/api/config"),
    env: {
      PAGES_ROLE: "app",
      ALLOW_AUTH: "disabled",
      AUTH_ACCESS_REASON: "Launching soon.",
    },
    next: async () =>
      new Response(
        JSON.stringify({ authEnabled: true, publicUrl: "https://askrocko.com" }),
        { headers: { "content-type": "application/json" } },
      ),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = (await response.json()) as Record<string, unknown>;
  assert.equal(data.authEnabled, false);
  assert.equal(data.authAccessReason, "Launching soon.");
  assert.equal(data.publicUrl, "https://askrocko.com");

  // A cold or unreachable API must not re-enable auth in the browser.
  const fallback = await onRequest({
    request: new Request("https://askrocko.com/api/config"),
    env: { PAGES_ROLE: "app", ALLOW_AUTH: "disabled" },
    next: async () => new Response("error code: 502", { status: 502 }),
  });
  assert.equal(fallback.status, 200);
  const fallbackData = (await fallback.json()) as Record<string, unknown>;
  assert.equal(fallbackData.authEnabled, false);
});

test("ALLOW_AUTH lets the auth host reopen without a code change", async () => {
  const authHostEnv = {
    PAGES_ROLE: "app",
    CANONICAL_ORIGIN: "https://askrocko.com",
    ALLOW_AUTH: "disabled",
  };

  const blocked = await onRequest(context("https://auth.askrocko.com/auth/login", authHostEnv));
  assert.equal(blocked.status, 302);
  assert.equal(blocked.headers.get("location"), "https://askrocko.com/auth/unavailable");

  const unavailable = await onRequest(
    context("https://auth.askrocko.com/auth/unavailable", authHostEnv),
  );
  assert.equal(unavailable.status, 200);

  const authApi = await onRequest(
    context("https://auth.askrocko.com/api/auth/v2/login", authHostEnv, "POST"),
  );
  assert.equal(authApi.status, 403);

  const reenabled = await onRequest(
    context("https://askrocko.com/auth/login", { PAGES_ROLE: "app", ALLOW_AUTH: "enabled" }),
  );
  assert.equal(reenabled.status, 302);
  assert.equal(reenabled.headers.get("location"), "https://auth.askrocko.com/auth/login");
});
