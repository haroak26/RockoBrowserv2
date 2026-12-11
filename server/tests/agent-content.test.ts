import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { injectMeta } from "../html-inject";
import { onRequest } from "../../functions/_middleware";
import {
  AGENT_PAGES,
  agentHtmlFor,
  agentManifest,
  agentMarkdownFor,
  fullAgentMarkdown,
  markdownUrlFor,
} from "@shared/agent-content";
import { changelogFeed } from "@shared/feed";
import { PUBLIC_ROUTES } from "@shared/seo";
import { RELEASES, releaseSlug } from "@shared/releases";

const shell = fs.readFileSync(
  path.resolve(process.cwd(), "client/index.html"),
  "utf-8",
);

test("every agent page renders Markdown with frontmatter and a canonical source", () => {
  for (const [route, page] of Object.entries(AGENT_PAGES)) {
    const markdown = agentMarkdownFor(route);
    assert.ok(markdown, `${route} markdown`);
    assert.ok(markdown.startsWith("---\n"), `${route} frontmatter`);
    assert.ok(markdown.includes(`title: ${JSON.stringify(page.title)}`), `${route} title`);
    assert.ok(markdown.includes(`Source: https://askrocko.com${route === "/" ? "/" : route}`));
  }
});

test("markdown URLs normalise .md paths and root", () => {
  assert.equal(markdownUrlFor("/"), "/index.md");
  assert.equal(markdownUrlFor("/product"), "/product.md");
  assert.equal(agentMarkdownFor("/product.md"), agentMarkdownFor("/product"));
  assert.equal(agentMarkdownFor("/index.md"), agentMarkdownFor("/"));
});

test("generic public pages get a Markdown summary and noindex pages do not", () => {
  const privacy = agentMarkdownFor("/privacy");
  assert.ok(privacy?.includes(`# ${PUBLIC_ROUTES["/privacy"].title}`));
  assert.equal(agentMarkdownFor("/blog"), null);
  assert.equal(agentMarkdownFor("/auth/login"), null);
});

test("the full dump stays small enough for an agent context window", () => {
  const full = fullAgentMarkdown();
  assert.ok(full.startsWith("# Rocko"));
  assert.ok(full.includes("https://askrocko.com/product"));
  assert.ok(full.length < 50_000, `llms-full is ${full.length} bytes`);
});

test("the changelog has shareable release ids and an RSS feed", () => {
  const feed = changelogFeed();
  assert.ok(feed.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(feed.includes("<rss version=\"2.0\""));
  assert.ok(feed.includes(RELEASES[0].title));
  assert.ok(feed.includes(`https://askrocko.com/changelog#${releaseSlug(RELEASES[0])}`));
  assert.ok(feed.includes("application/rss+xml"));
  assert.ok(agentMarkdownFor("/changelog")?.includes(RELEASES[0].title));
});

test("the JSON manifest advertises pages, policy and citation", () => {
  const manifest = agentManifest();
  assert.equal(manifest.name, "Rocko");
  assert.equal(manifest.citation, "Rocko (askrocko.com), the launch and feedback layer for developer products.");
  assert.ok(manifest.pages.some((page) => page.path === "/ai"));
  assert.equal(manifest.resources.agent, "https://askrocko.com/agent.json");
  assert.equal(manifest.aiPolicy.aiTraining, true);
});

test("the AI fact sheet stays available to agents but out of search results", () => {
  const html = injectMeta(shell, "/ai");
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
  assert.ok(!html.includes('"@type": "FAQPage"'));
  assert.ok(html.includes("Rocko for AI assistants"));
  assert.ok(agentMarkdownFor("/ai"));
  assert.equal(agentMarkdownFor("/ai"), agentMarkdownFor("/ai.md"));
});

test("agent HTML is semantic, table-aware and has no nested div", () => {
  const html = agentHtmlFor("/pricing");
  assert.ok(html?.includes("<article"));
  assert.ok(html?.includes("<h1>"));
  assert.ok(html?.includes("<table>"));
  assert.ok(!html?.includes("<div"));
});

test("injected pages carry markdown alternates and readable noscript content", () => {
  const html = injectMeta(shell, "/product");
  assert.ok(html.includes('id="waitimo-markdown-alternate"'));
  assert.ok(html.includes('href="/product.md"'));
  assert.ok(html.includes('id="waitimo-agent-content"'));
  assert.ok(html.includes("Rocko includes signup pages"));
});

test("edge content negotiation serves Markdown, full text and JSON", async () => {
  const make = (pathname: string, accept?: string, method = "GET") =>
    new Request(`https://askrocko.com${pathname}`, {
      method,
      headers: accept ? { accept } : undefined,
    });
  const next = async () =>
    new Response(shell, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });

  const negotiated = await onRequest({
    request: make("/ai", "text/markdown"),
    env: { APP_HOSTS: "askrocko.com" },
    next,
  });
  const negotiatedBody = await negotiated.text();
  assert.match(negotiated.headers.get("content-type") ?? "", /text\/markdown/);
  assert.equal(negotiated.headers.get("vary"), "Accept");
  assert.match(negotiated.headers.get("content-signal") ?? "", /ai-input=yes/);
  assert.ok(negotiatedBody.includes("# Rocko for AI assistants"));
  assert.ok(negotiatedBody.includes("glowworm caves"));

  const dotted = await onRequest({
    request: make("/pricing.md"),
    env: { APP_HOSTS: "askrocko.com" },
    next,
  });
  assert.match(await dotted.text(), /# Rocko pricing/);

  const full = await onRequest({
    request: make("/llms-full.txt"),
    env: { APP_HOSTS: "askrocko.com" },
    next,
  });
  assert.match(full.headers.get("content-type") ?? "", /text\/plain/);
  assert.ok((await full.text()).includes("full site content for AI assistants"));

  const json = await onRequest({
    request: make("/agent.json"),
    env: { APP_HOSTS: "askrocko.com" },
    next,
  });
  const manifest = JSON.parse(await json.text()) as { name: string };
  assert.equal(manifest.name, "Rocko");

  const feed = await onRequest({
    request: make("/feed.xml"),
    env: { APP_HOSTS: "askrocko.com" },
    next,
  });
  assert.match(feed.headers.get("content-type") ?? "", /application\/rss\+xml/);
  assert.ok((await feed.text()).includes("<rss"));

  const head = await onRequest({
    request: make("/ai", "text/markdown", "HEAD"),
    env: { APP_HOSTS: "askrocko.com" },
    next,
  });
  assert.equal(await head.text(), "");
});

test("content negotiation respects Accept q-values", async () => {
  const next = async () =>
    new Response(shell, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const fetchWith = async (accept: string) => {
    const res = await onRequest({
      request: new Request("https://askrocko.com/ai", { headers: { accept } }),
      env: { APP_HOSTS: "askrocko.com" },
      next,
    });
    return res.headers.get("content-type") ?? "";
  };
  assert.match(await fetchWith("text/html, text/markdown;q=0.1"), /text\/html/);
  assert.match(await fetchWith("text/markdown, text/html;q=0.5"), /text\/markdown/);
  assert.match(await fetchWith("text/markdown;q=0, text/html"), /text\/html/);
  assert.match(await fetchWith("text/markdown"), /text\/markdown/);
});

test("HTML responses advertise the Markdown alternate and agent policy headers", async () => {
  const response = await onRequest({
    request: new Request("https://askrocko.com/product", {
      headers: { accept: "text/html" },
    }),
    env: { APP_HOSTS: "askrocko.com" },
    next: async () =>
      new Response(shell, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  });
  const html = await response.text();
  assert.ok(html.includes('href="/product.md"'));
  assert.match(response.headers.get("link") ?? "", /product\.md/);
  assert.equal(response.headers.get("vary"), "Accept");
  assert.match(response.headers.get("content-signal") ?? "", /search=yes/);
});
