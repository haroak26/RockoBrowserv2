import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { injectMeta } from "../html-inject";
import { onRequest } from "../../functions/_middleware";
import { PUBLIC_ROUTES } from "@shared/seo";

const shell = fs.readFileSync(
  path.resolve(process.cwd(), "client/index.html"),
  "utf-8",
);

const titleOf = (html: string) => html.match(/<title>([^<]*)<\/title>/)?.[1];
const robotsOf = (html: string) =>
  html.match(/<meta name="robots" content="([^"]*)"/)?.[1];
const canonicalOf = (html: string) =>
  html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];

test("every public route gets its own title, description and canonical", () => {
  for (const [route, meta] of Object.entries(PUBLIC_ROUTES)) {
    const html = injectMeta(shell, route);
    assert.equal(titleOf(html), meta.title, `${route} title`);
    assert.ok(
      html.includes(`<meta name="description" content="${meta.description.replace(/&/g, "&amp;")}" />`),
      `${route} description`,
    );
    const expectedCanonical = `https://askrocko.com${route === "/" ? "/" : route}`;
    assert.equal(canonicalOf(html), expectedCanonical, `${route} canonical`);
    const expectedRobots = meta.indexable === false ? "noindex, nofollow" : "index, follow";
    assert.equal(robotsOf(html), expectedRobots, `${route} robots`);
  }
});

test("public titles are unique and carry the right product brand", () => {
  const titles = Object.values(PUBLIC_ROUTES).map((meta) => meta.title);
  assert.equal(new Set(titles).size, titles.length, "titles must be unique");
  for (const title of titles) {
    assert.ok(
      title.includes("Rocko") || title.includes("WaitBase") || title.includes("Rocko"),
      `${title} includes a product brand`,
    );
  }
});

test("app, auth and member sign-in routes are noindexed", () => {
  for (const route of [
    "/projects/home",
    "/projects/subscribers",
    "/auth/login",
    "/acme/c/beta/auth",
    "/account/profile",
    "/team/manage",
    "/private/admin",
    "/invite/abc",
    "/community/edit",
    "/unsubscribe",
  ]) {
    const html = injectMeta(shell, route);
    assert.equal(robotsOf(html), "noindex, nofollow", `${route} robots`);
  }
});

test("the post-confirmation screen is noindexed but the waitlist itself is not", () => {
  assert.equal(robotsOf(injectMeta(shell, "/acme/w/maya")), "index, follow");
  assert.equal(titleOf(injectMeta(shell, "/acme/w/maya")), "Join the Waitlist | Rocko");
  assert.equal(robotsOf(injectMeta(shell, "/acme/w/maya/confirmed")), "noindex, nofollow");
});

test("unknown paths are noindexed with a neutral title", () => {
  const html = injectMeta(shell, "/definitely-not-a-page");
  assert.equal(titleOf(html), "Page Not Found | Rocko");
  assert.equal(robotsOf(html), "noindex, nofollow");
  assert.equal(canonicalOf(html), "https://askrocko.com/definitely-not-a-page");
});

test("landing carries product schemas, FAQ schema and the markdown sibling", () => {
  const html = injectMeta(shell, "/");
  assert.ok(html.includes('"@type": "SoftwareApplication"'));
  assert.ok(html.includes('"@type": "Organization"'));
  assert.ok(html.includes('"@type": "WebSite"'));
  assert.ok(html.includes('"@type": "FAQPage"'));
  assert.ok(html.includes('type="text/markdown"'));
  assert.ok(html.includes('"disambiguatingDescription"'));
  assert.ok(html.includes('"alternateName"'));
});

test("stack tabs keep their own titles while launch ids keep the detail title", () => {
  for (const [tab, label] of Object.entries({
    home: "WaitBase | Launches Worth Joining Early",
    browse: "WaitBase | Browse Every Launch",
    top: "WaitBase | Top 10 Launches",
  })) {
    const html = injectMeta(shell, `/devbase/${tab}`);
    assert.equal(titleOf(html), label);
    assert.equal(robotsOf(html), "index, follow");
  }
  const search = injectMeta(shell, "/devbase/search");
  assert.equal(titleOf(search), "Search WaitBase");
  assert.equal(robotsOf(search), "noindex, nofollow");
  const detail = injectMeta(shell, "/devbase/2e0f4e1a-1e6a-4a4d-9a0f-6a0d1f0c3b21");
  assert.equal(titleOf(detail), "WaitBase | Launch Details");
  assert.equal(robotsOf(detail), "index, follow");
});

test("legacy /stack paths redirect to /devbase metadata", () => {
  const home = injectMeta(shell, "/stack/home");
  assert.equal(titleOf(home), "WaitBase | Launches Worth Joining Early");
  assert.equal(robotsOf(home), "noindex, nofollow");
  assert.equal(canonicalOf(home), "https://askrocko.com/devbase/home");

  const detail = injectMeta(shell, "/stack/2e0f4e1a-1e6a-4a4d-9a0f-6a0d1f0c3b21");
  assert.equal(titleOf(detail), "WaitBase | Launch Details");
  assert.equal(robotsOf(detail), "noindex, nofollow");
  assert.equal(
    canonicalOf(detail),
    "https://askrocko.com/devbase/2e0f4e1a-1e6a-4a4d-9a0f-6a0d1f0c3b21",
  );
});

test("Stack host paths resolve to their Stack metadata", () => {
  for (const [path, title] of Object.entries({
    "/home": "WaitBase | Launches Worth Joining Early",
    "/browse": "WaitBase | Browse Every Launch",
    "/top": "WaitBase | Top 10 Launches",
  })) {
    const html = injectMeta(shell, `https://stack.askrocko.com${path}`);
    assert.equal(titleOf(html), title, `${path} title on the Stack host`);
    assert.equal(robotsOf(html), "index, follow", `${path} robots on the Stack host`);
    assert.equal(
      canonicalOf(html),
      `https://askrocko.com/devbase${path}`,
      `${path} canonical on the Stack host`,
    );
  }

  const detail = injectMeta(
    shell,
    "https://stack.askrocko.com/2e0f4e1a-1e6a-4a4d-9a0f-6a0d1f0c3b21",
  );
  assert.equal(titleOf(detail), "WaitBase | Launch Details");
  assert.equal(robotsOf(detail), "index, follow");
});

test("Stack pages use the Stack favicon by path and by host", () => {
  for (const url of [
    "/stack/today",
    "https://stack.askrocko.com/today",
    "https://waitline.askrocko.com/today",
    "https://launchboard.askrocko.com/today",
  ]) {
    const html = injectMeta(shell, url);
    assert.ok(html.includes('href="/stack-favicon.svg?v=3"'), `${url} uses the Stack icon`);
    assert.ok(html.includes('content="#2E933C"'), `${url} uses the Stack theme colour`);
    assert.ok(!html.includes('href="/favicon.svg?v=18"'), `${url} drops the Rocko icon`);
  }

  const waitimo = injectMeta(shell, "/");
  assert.ok(waitimo.includes('href="/favicon.svg?v=18"'));
  assert.ok(waitimo.includes('content="#2B9348"'));
});

test("the homepage names Rocko in one WebSite object with the canonical URL", () => {
  const html = injectMeta(shell, "/");
  const match = html.match(
    /<script id="waitimo-jsonld" type="application\/ld\+json">([\s\S]*?)<\/script>/,
  );
  assert.ok(match, "homepage JSON-LD is present");
  const graph = JSON.parse(match![1]) as { "@graph": { "@type": string; name?: string; url?: string; alternateName?: unknown }[] };
  const sites = graph["@graph"].filter((node) => node["@type"] === "WebSite");
  assert.equal(sites.length, 1, "one WebSite node");
  assert.equal(sites[0].name, "Rocko");
  assert.equal(sites[0].url, "https://askrocko.com/");
  assert.ok(
    !JSON.stringify(sites[0].alternateName ?? "").includes("askrocko.com"),
    "the domain must not compete with the brand name",
  );
});

test("pricing carries the FAQ schema", () => {
  const html = injectMeta(shell, "/pricing");
  assert.ok(html.includes('"@type": "FAQPage"'));
  assert.ok(!html.includes('"@type": "SoftwareApplication"'));
});

test("the Cloudflare edge middleware rewrites the shell per route", async () => {
  const requestFor = (path: string) =>
    new Request(`https://askrocko.com${path}`, { headers: { accept: "text/html" } });
  const respond = async (path: string) => {
    const response = await onRequest({
      request: requestFor(path),
      env: { APP_HOSTS: "askrocko.com" },
      next: async () =>
        new Response(shell, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8", etag: "stale" },
        }),
    });
    return { response, html: await response.text() };
  };

  const product = await respond("/product");
  assert.equal(titleOf(product.html), PUBLIC_ROUTES["/product"].title);
  assert.equal(robotsOf(product.html), "index, follow");
  assert.equal(product.response.headers.get("etag"), null);

  const missing = await respond("/definitely-not-a-page");
  assert.equal(titleOf(missing.html), "Page Not Found | Rocko");
  assert.equal(robotsOf(missing.html), "noindex, nofollow");
});

test("robots.txt and sitemap.xml ship in the public folder", () => {
  const robots = fs.readFileSync(path.resolve(process.cwd(), "client/public/robots.txt"), "utf-8");
  const sitemap = fs.readFileSync(path.resolve(process.cwd(), "client/public/sitemap.xml"), "utf-8");
  assert.ok(robots.includes("Sitemap: https://askrocko.com/sitemap.xml"));
  assert.ok(robots.includes("Disallow: /projects/"));
  assert.ok(robots.includes("Content-Signal: search=yes, ai-train=yes, ai-input=yes"));
  assert.ok(robots.indexOf("User-agent: *") < robots.indexOf("Content-Signal:"));
  for (const [route, meta] of Object.entries(PUBLIC_ROUTES)) {
    const loc = `https://askrocko.com${route === "/" ? "/" : route}`;
    if (meta.indexable === false) {
      assert.ok(!sitemap.includes(`<loc>${loc}</loc>`), `sitemap excludes ${loc}`);
    } else {
      assert.ok(sitemap.includes(`<loc>${loc}</loc>`), `sitemap has ${loc}`);
    }
  }
  // Template previews are not real routes; a sitemap full of 404s erodes trust.
  assert.ok(!sitemap.includes("/templates/"));
});

test("the favicon is declared, stable and at least 48px square", () => {
  assert.match(shell, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg\?v=\d+" \/>/);
  assert.match(shell, /<link rel="icon" type="image\/png" sizes="48x48" href="\/favicon-48\.png\?v=\d+" \/>/);
  assert.match(shell, /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png\?v=\d+" \/>/);
  const png = fs.readFileSync(path.resolve(process.cwd(), "client/public/favicon-48.png"));
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.ok(width >= 48 && height >= 48, "favicon is at least 48px square");
  assert.equal(width, height, "favicon is square");
});

test("SEO files are served as static assets, not through the SPA function", () => {
  const routes = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "client/public/_routes.json"), "utf-8"),
  ) as { exclude: string[] };
  for (const file of [
    "/robots.txt",
    "/sitemap.xml",
    "/llms.txt",
    "/.well-known/ai-plugin.json",
    "/openapi.json",
  ]) {
    assert.ok(routes.exclude.includes(file), `${file} excluded from function routing`);
  }
  const llms = fs.readFileSync(path.resolve(process.cwd(), "client/public/llms.txt"), "utf-8");
  assert.ok(llms.startsWith("# Rocko"));
  assert.ok(llms.includes("https://askrocko.com/llms-full.txt"));
  assert.ok(llms.includes("https://askrocko.com/agent.json"));
  assert.ok(llms.includes("https://askrocko.com/ai"));
});

test("ChatGPT plugin manifest and OpenAPI spec ship in the public folder", () => {
  const manifest = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), "client/public/.well-known/ai-plugin.json"),
      "utf-8",
    ),
  ) as {
    api?: { url?: string; has_user_authentication?: boolean };
    auth?: {
      type?: string;
      client_url?: string;
      authorization_url?: string;
      scope?: string;
    };
    name_for_model?: string;
  };
  assert.equal(manifest.name_for_model, "waitimo");
  assert.equal(manifest.auth?.type, "oauth");
  assert.equal(manifest.auth?.client_url, "https://askrocko.com/oauth/authorize");
  assert.equal(manifest.auth?.authorization_url, "https://askrocko.com/api/oauth/token");
  assert.equal(manifest.auth?.scope, "read write");
  assert.equal(manifest.api?.has_user_authentication, true);
  assert.equal(manifest.api?.url, "https://askrocko.com/openapi.json");

  const spec = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "client/public/openapi.json"), "utf-8"),
  ) as {
    openapi?: string;
    paths?: Record<string, { post?: unknown; patch?: unknown }>;
  };
  assert.ok(spec.openapi?.startsWith("3."));
  assert.ok(spec.paths?.["/api/featured"]);
  assert.ok(spec.paths?.["/api/public/workspaces/{workspaceSlug}/waitlists/{waitlistSlug}"]);
  assert.ok(spec.paths?.["/api/communities/{slug}"]);
  assert.ok(spec.paths?.["/api/waitlists"]?.post);
  assert.ok(spec.paths?.["/api/waitlists/{waitlistId}/status"]?.patch);
});
