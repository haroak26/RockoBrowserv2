import test from "node:test";
import assert from "node:assert/strict";
import { isTenantApiAllowed } from "../../functions/_middleware";
import { proxyToApi } from "../../functions/_lib/proxy";

test("tenant domains can bootstrap CSRF and read public branding", () => {
  assert.equal(isTenantApiAllowed("/api/csrf"), true);
  assert.equal(isTenantApiAllowed("/api/config"), true);
  assert.equal(
    isTenantApiAllowed("/api/public/workspaces/acme/communities/hello-world-community/branding"),
    true,
  );
});

test("tenant domains can sign members in and out", () => {
  for (const path of [
    "/api/communities/hello-world-community/member",
    "/api/communities/hello-world-community/member/login",
    "/api/communities/hello-world-community/member/magic",
    "/api/communities/hello-world-community/member/logout",
    "/api/communities/hello-world-community/member/forgot-password",
    "/api/communities/hello-world-community/member/google",
  ]) {
    assert.equal(isTenantApiAllowed(path), true, path);
  }
});

test("tenant domains stay closed to product and owner APIs", () => {
  for (const path of [
    "/api/auth/v2/login",
    "/api/me",
    "/api/communities/mine",
    "/api/communities/slug-available",
    "/api/projects",
  ]) {
    assert.equal(isTenantApiAllowed(path), false, path);
  }
});

test("the Pages proxy forwards the browser host so auth cookies stay host-scoped", async () => {
  const originalFetch = globalThis.fetch;
  const forwardedHosts: Array<string | null> = [];
  globalThis.fetch = (async (_input, init) => {
    forwardedHosts.push(new Headers(init?.headers).get("x-forwarded-host"));
    return new Response(JSON.stringify({ token: "t" }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "set-cookie": "XSRF-TOKEN=t; Path=/; Secure; SameSite=Lax",
      },
    });
  }) as typeof fetch;

  try {
    const direct = await proxyToApi(
      new Request("https://acme.askrocko.site/api/csrf"),
      { API_ORIGIN: "https://api.test" },
    );
    assert.equal(direct.status, 200);
    assert.equal(
      direct.headers.get("set-cookie"),
      "XSRF-TOKEN=t; Path=/; Secure; SameSite=Lax",
      "a host-only cookie reaches the browser unchanged",
    );

    await proxyToApi(
      new Request("https://waitimo-site.pages.dev/api/csrf", {
        headers: { "x-forwarded-host": "beta.askrocko.site" },
      }),
      { API_ORIGIN: "https://api.test" },
    );

    assert.deepEqual(forwardedHosts, ["acme.askrocko.site", "beta.askrocko.site"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
