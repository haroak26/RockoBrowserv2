import { useEffect } from "react";
import { useLocation } from "wouter";
import { SITE_NAME, routeMetaFor } from "@shared/seo";
import { seoGraphFor } from "@shared/seo-html";
import { agentMarkdownFor, markdownUrlFor } from "@shared/agent-content";
import { isStackHost } from "@/lib/stack-url";

/**
 * Keeps document title, description, canonical, robots and structured data in
 * sync with the route during client-side navigation. The server/edge injects
 * the same values into the first HTML response (see shared/seo-html.ts); this
 * component handles every navigation after that, so bots that execute
 * JavaScript and humans sharing links both see the right page name.
 */

function upsertMeta(kind: "name" | "property", key: string, content: string) {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${kind}="${key}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(kind, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);
}

function upsertCanonical(href: string) {
  let tag = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!tag) {
    tag = document.createElement("link");
    tag.rel = "canonical";
    document.head.appendChild(tag);
  }
  tag.href = href;
}

function syncJsonLd(requestPath: string) {
  const existing = document.head.querySelector<HTMLScriptElement>("#waitimo-jsonld");
  const graph = seoGraphFor(requestPath);
  if (!graph) {
    existing?.remove();
    return;
  }
  const tag = existing ?? document.createElement("script");
  tag.id = "waitimo-jsonld";
  tag.type = "application/ld+json";
  tag.textContent = JSON.stringify(graph);
  if (!existing) document.head.appendChild(tag);
}

function setRobots(content: string) {
  upsertMeta("name", "robots", content);
  upsertMeta("name", "googlebot", content);
}

function syncMarkdownAlternate(requestPath: string | null) {
  const existing = document.head.querySelector<HTMLLinkElement>("#waitimo-markdown-alternate");
  if (!requestPath || !agentMarkdownFor(requestPath)) {
    existing?.remove();
    return;
  }
  const tag = existing ?? document.createElement("link");
  tag.id = "waitimo-markdown-alternate";
  tag.rel = "alternate";
  tag.type = "text/markdown";
  tag.href = markdownUrlFor(requestPath);
  tag.title = "Rocko page as Markdown";
  if (!existing) document.head.appendChild(tag);
}

export function SeoManager() {
  const [path] = useLocation();

  useEffect(() => {
    const devbase =
      path === "/devbase" ||
      path.startsWith("/devbase/") ||
      path === "/stack" ||
      path.startsWith("/stack/") ||
      (typeof window !== "undefined" && isStackHost(window.location.hostname));
    upsertMeta("property", "og:site_name", devbase ? "WaitBase" : SITE_NAME);
    const meta = routeMetaFor(
      path,
      typeof window === "undefined" ? undefined : window.location.hostname,
    );

    // Unknown and app-only routes keep their own titles; only make sure they
    // never inherit marketing structured data from the previous page.
    if (!meta) {
      syncJsonLd(path);
      syncMarkdownAlternate(null);
      return;
    }

    if (!meta.indexable) {
      document.title = meta.title;
      upsertMeta("name", "description", meta.description);
      upsertMeta("property", "og:title", meta.title);
      upsertMeta("property", "og:description", meta.description);
      upsertMeta("name", "twitter:title", meta.title);
      upsertMeta("name", "twitter:description", meta.description);
      upsertCanonical(meta.canonical);
      setRobots("noindex, nofollow");
      syncJsonLd(path);
      syncMarkdownAlternate(null);
      return;
    }

    document.title = meta.title;
    upsertMeta("name", "description", meta.description);
    upsertMeta("property", "og:title", meta.title);
    upsertMeta("property", "og:description", meta.description);
    upsertMeta("property", "og:url", meta.canonical);
    upsertMeta("name", "twitter:title", meta.title);
    upsertMeta("name", "twitter:description", meta.description);
    upsertCanonical(meta.canonical);
    setRobots("index, follow");
    syncJsonLd(path);
    syncMarkdownAlternate(path);
  }, [path]);

  return null;
}
