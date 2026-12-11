import test from "node:test";
import assert from "node:assert/strict";
import worker, { canonicalRedirect } from "../../workers/site-proxy.js";

test("the bare site domain and www redirect to the canonical origin", () => {
  assert.equal(canonicalRedirect("askrocko.site", "askrocko.site"), "https://askrocko.com");
  assert.equal(canonicalRedirect("WAITIMO.SITE.", "askrocko.site"), "https://askrocko.com");
  assert.equal(canonicalRedirect("www.askrocko.site", "askrocko.site"), "https://askrocko.com");
  assert.equal(
    canonicalRedirect("askrocko.site", "askrocko.site", "https://askrocko.com/"),
    "https://askrocko.com",
  );
});

test("workspace subdomains and unrelated hosts are not redirected", () => {
  assert.equal(canonicalRedirect("acme.askrocko.site", "askrocko.site"), null);
  assert.equal(canonicalRedirect("deep.acme.askrocko.site", "askrocko.site"), null);
  assert.equal(canonicalRedirect("askrocko.com", "askrocko.site"), null);
  assert.equal(canonicalRedirect("", "askrocko.site"), null);
});

test("the worker redirects the apex with its path and query, then proxies subdomains", async () => {
  const originalFetch = globalThis.fetch;
  const proxied: string[] = [];
  globalThis.fetch = (async (input) => {
    proxied.push(String(input));
    return new Response("site", { status: 200 });
  }) as typeof fetch;

  try {
    const redirect = await worker.fetch(new Request("https://askrocko.site/pricing?ref=x"), {});
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), "https://askrocko.com/pricing?ref=x");

    const res = await worker.fetch(new Request("https://acme.askrocko.site/w/beta"), {
      SITE_ORIGIN: "https://waitimo-site.pages.dev",
      SITE_DOMAIN: "askrocko.site",
    });
    assert.equal(res.status, 200);
    assert.deepEqual(proxied, ["https://waitimo-site.pages.dev/w/beta"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
