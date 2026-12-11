import {
  ABOUT_FAQS,
  BRAND_ALTERNATE_NAMES,
  CONTACT_EMAIL,
  LANDING_FAQS,
  PRICING_FAQS,
  SITE_NAME,
  SITE_TAGLINE,
  SITE_UPDATED,
  SITE_URL,
  SOCIAL_PROFILES,
  routeMetaFor,
  type RouteMeta,
} from "./seo";
import { agentHtmlFor, agentMarkdownFor, markdownUrlFor } from "./agent-content";
import {
  LEGACY_LAUNCHBOARD_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  STACK_HOST,
} from "./host";

/*
 * HTML head injection for crawlers.
 *
 * The client is an SPA, so the served shell is the first (and for some
 * crawlers, only) thing search engines read. This module rewrites the head
 * with per-route titles, descriptions, canonicals, social tags and a single
 * JSON-LD @graph so Google can resolve Rocko as a brand/entity — not as a
 * misspelling of Waitomo, New Zealand.
 *
 * It is pure string work on purpose: the Express server, Vite and the
 * Cloudflare Pages middleware all import this exact module, so the metadata
 * cannot drift between hosting paths.
 */

const ORGANIZATION_ID = `${SITE_URL}/#organization`;
const WEBSITE_ID = `${SITE_URL}/#website`;
const SOFTWARE_ID = `${SITE_URL}/#software`;
const LOGO_URL = `${SITE_URL}/icon-512.png`;
const IMAGE_URL = `${SITE_URL}/og-image.png`;
const IMAGE_ALT = "Rocko — waitlists that become feedback loops";

function getPath(url: string): string {
  try {
    return new URL(url, "http://localhost").pathname;
  } catch {
    return url;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Replace the content of a meta tag, or append it when missing. */
function setMeta(html: string, kind: "name" | "property", key: string, content: string): string {
  const escaped = escapeHtml(content);
  const re = new RegExp(
    `(<meta\\s+${kind}="${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s+content=")[^"]*(")`,
    "i",
  );
  if (re.test(html)) return html.replace(re, (_match, before: string, after: string) => before + escaped + after);
  return html.replace("</head>", `  <meta ${kind}="${key}" content="${escaped}" />\n</head>`);
}

function setTitle(html: string, title: string): string {
  const tag = `<title>${escapeHtml(title)}</title>`;
  if (/<title>[^<]*<\/title>/i.test(html)) {
    return html.replace(/<title>[^<]*<\/title>/i, () => tag);
  }
  return html.replace("</head>", `  ${tag}\n</head>`);
}

function setCanonical(html: string, href: string): string {
  const re = /(<link\s+rel="canonical"\s+href=")[^"]*(")/i;
  const safe = escapeHtml(href);
  if (re.test(html)) return html.replace(re, (_match, before: string, after: string) => before + safe + after);
  return html.replace("</head>", `  <link rel="canonical" href="${escapeHtml(href)}" />\n</head>`);
}

function setRobots(html: string, content: string): string {
  html = setMeta(html, "name", "robots", content);
  return setMeta(html, "name", "googlebot", content);
}

const JSONLD_RE = /<script\b[^>]*\bid="waitimo-jsonld"[^>]*>[\s\S]*?<\/script>\s*/i;
const MARKDOWN_RE = /<script\b[^>]*\bid="waitimo-markdown"[^>]*>[\s\S]*?<\/script>\s*/i;
const AGENT_CONTENT_RE = /<div id="waitimo-agent-content">[\s\S]*?<\/div>/i;
const MD_ALTERNATE_RE = /<link\b[^>]*\bid="waitimo-markdown-alternate"[^>]*>\s*/i;

function setJsonLd(html: string, graph: object | null): string {
  html = html.replace(JSONLD_RE, "");
  if (!graph) return html;
  const tag = `<script id="waitimo-jsonld" type="application/ld+json">\n${JSON.stringify(graph, null, 2)}\n  </script>`;
  return html.replace("</head>", `  ${tag}\n</head>`);
}

function setMarkdownSibling(html: string, markdown: string | null): string {
  html = html.replace(MARKDOWN_RE, "");
  if (!markdown) return html;
  const tag = `<script id="waitimo-markdown" type="text/markdown" aria-hidden="true">\n${markdown.trim()}\n  </script>`;
  return html.replace("</head>", `  ${tag}\n</head>`);
}

/** Point agents at this route's Markdown alternate for content negotiation. */
function setMarkdownAlternate(html: string, href: string | null): string {
  html = html.replace(MD_ALTERNATE_RE, "");
  if (!href) return html;
  const tag = `<link id="waitimo-markdown-alternate" rel="alternate" type="text/markdown" href="${escapeHtml(href)}" title="Rocko page as Markdown" />`;
  return html.replace("</head>", `  ${tag}\n</head>`);
}

/**
 * Replace the no-JS fallback with the same facts the page shows. AI crawlers
 * often do not execute JavaScript, so this <noscript> content is the only
 * readable body they get from an otherwise client-rendered shell.
 */
function setAgentContent(html: string, content: string | null): string {
  if (!AGENT_CONTENT_RE.test(html)) return html;
  return html.replace(
    AGENT_CONTENT_RE,
    () => `<div id="waitimo-agent-content">${content ?? ""}</div>`,
  );
}

function simpleAgentContent(title: string, description: string): string {
  return [
    '<article lang="en-GB" data-waitimo-agent-content="true">',
    `<h1>${escapeHtml(title)}</h1>`,
    `<p>${escapeHtml(description)}</p>`,
    `<p><a href="${SITE_URL}/">Rocko home</a></p>`,
    "</article>",
  ].join("\n");
}

function logoNode(caption?: string): object {
  return {
    "@type": "ImageObject",
    url: LOGO_URL,
    width: 512,
    height: 512,
    ...(caption ? { caption } : {}),
  };
}

function organizationNode(): object {
  return {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: SITE_NAME,
    alternateName: BRAND_ALTERNATE_NAMES,
    url: `${SITE_URL}/`,
    logo: logoNode(SITE_NAME),
    image: IMAGE_URL,
    description:
      "Rocko is the launch and feedback layer for developer products: waitlist pages, referrals, a feedback board, roadmap, changelog and releases in one workspace.",
    disambiguatingDescription:
      "Rocko is a launch and feedback platform for developer products. It is not affiliated with Waitomo, the glowworm cave district in New Zealand.",
    slogan: "Waitlists that become feedback loops.",
    email: CONTACT_EMAIL,
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer support",
        email: CONTACT_EMAIL,
        url: `${SITE_URL}/contact`,
        availableLanguage: ["English"],
      },
    ],
    address: {
      "@type": "PostalAddress",
      addressCountry: "GB",
    },
    areaServed: {
      "@type": "Place",
      name: "Worldwide",
    },
    sameAs: SOCIAL_PROFILES,
    knowsAbout: [
      "Waitlist software",
      "Early access",
      "Referral rewards",
      "Double opt-in email",
      "Product analytics",
      "Community management",
    ],
    brand: {
      "@type": "Brand",
      name: SITE_NAME,
      logo: LOGO_URL,
    },
  };
}

function websiteNode(): object {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: `${SITE_URL}/`,
    name: SITE_NAME,
    alternateName: BRAND_ALTERNATE_NAMES,
    description: SITE_TAGLINE,
    publisher: { "@id": ORGANIZATION_ID },
    inLanguage: "en-GB",
  };
}

function softwareNode(): object {
  return {
    "@type": "SoftwareApplication",
    "@id": SOFTWARE_ID,
    name: SITE_NAME,
    alternateName: BRAND_ALTERNATE_NAMES,
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Waitlist software",
    operatingSystem: "Web",
    url: `${SITE_URL}/`,
    description:
      "Rocko turns early interest into launch momentum: collect signups, reward referrals, and keep your first users close after launch.",
    publisher: { "@id": ORGANIZATION_ID },
    brand: { "@id": ORGANIZATION_ID },
    isAccessibleForFree: true,
    inLanguage: "en-GB",
    featureList: [
      "Shareable waitlist signup pages",
      "Referral rewards that move members up the list",
      "Double opt-in email confirmation",
      "Custom branding, colours and templates",
      "Member analytics and CSV export",
      "Community board with roadmap and changelog",
      "Arc Autofill, Arc Create and Arc Triage, the AI surfaces of the Arc agent",
      "Custom domains and member communities",
    ],
    offers: [
      {
        "@type": "Offer",
        name: "Free",
        price: "0",
        priceCurrency: "USD",
        url: `${SITE_URL}/pricing`,
        description: "1 waitlist, 1 community, 100 Arc Triage requests/month and unlimited members.",
      },
      {
        "@type": "Offer",
        name: "Basic",
        price: "10",
        priceCurrency: "USD",
        url: `${SITE_URL}/pricing`,
        description: "5 waitlists, 1 community, boards, API and MCP, 500 Arc Triage requests/month.",
      },
      {
        "@type": "Offer",
        name: "Business",
        price: "30",
        priceCurrency: "USD",
        url: `${SITE_URL}/pricing`,
        description: "Unlimited waitlists, a custom domain, no Rocko branding, API and MCP, 1,500 Arc Triage requests/month.",
      },
    ],
    screenshot: IMAGE_URL,
  };
}

function breadcrumbLabel(path: string): string {
  const segment = path.split("/").filter(Boolean).pop() ?? "Home";
  return segment
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function breadcrumbNode(path: string, canonical: string): object {
  const pageLabel = breadcrumbLabel(path);
  return {
    "@type": "BreadcrumbList",
    "@id": `${canonical}#breadcrumb`,
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: SITE_NAME,
        item: `${SITE_URL}/`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: pageLabel,
        item: canonical,
      },
    ],
  };
}

function webpageType(path: string): string {
  if (path === "/contact") return "ContactPage";
  if (path === "/pricing") return "WebPage";
  return "WebPage";
}

function webpageNode(path: string, meta: RouteMeta, canonical: string): object {
  return {
    "@type": webpageType(path),
    "@id": `${canonical}#webpage`,
    url: canonical,
    name: meta.title,
    description: meta.description,
    isPartOf: { "@id": WEBSITE_ID },
    about: { "@id": ORGANIZATION_ID },
    author: { "@id": ORGANIZATION_ID },
    publisher: { "@id": ORGANIZATION_ID },
    primaryImageOfPage: {
      "@type": "ImageObject",
      url: IMAGE_URL,
      width: 1200,
      height: 630,
      caption: IMAGE_ALT,
    },
    dateModified: SITE_UPDATED,
    inLanguage: "en-GB",
  };
}

function faqNode(items: { q: string; a: string }[], canonical: string): object {
  return {
    "@type": "FAQPage",
    "@id": `${canonical}#faq`,
    url: canonical,
    isPartOf: { "@id": `${canonical}#webpage` },
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}

function faqsFor(path: string): { q: string; a: string }[] {
  if (path === "/") return LANDING_FAQS;
  if (path === "/pricing") return PRICING_FAQS;
  if (path === "/ai") return [LANDING_FAQS[0], LANDING_FAQS[5], ABOUT_FAQS[3]];
  return [];
}

function structuredData(path: string, meta: RouteMeta, canonical: string): object {
  const graph: object[] = [organizationNode(), websiteNode()];

  if (path === "/") {
    graph.push(softwareNode());
  }
  graph.push(webpageNode(path, meta, canonical));

  if (path !== "/") {
    graph.push(breadcrumbNode(path, canonical));
  }

  const faqs = faqsFor(path);
  if (faqs.length > 0) {
    graph.push(faqNode(faqs, canonical));
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}

/** Plain-markdown sibling of the landing page for AI answer engines. */
const LANDING_MARKDOWN = `
# Rocko: waitlists that become feedback loops

Rocko is the launch and feedback layer for developer products. Collect your first members with a waitlist, then let them shape what you build with feedback, roadmap and releases. Rocko is not affiliated with Waitomo, New Zealand.

## Core features
- **Signup pages**: pick a template, add your branding, and share one link
- **Referrals**: every confirmed referral moves a member up the list
- **Confirmations**: double opt-in email for every member
- **Branding and domains**: make the page and emails yours
- **Analytics**: watch signups, referrals and momentum in real time
- **Feedback**: a board, votes, roadmap and releases
- **Arc**: Arc Autofill fills a workspace from a site, Arc Create builds a waitlist from one prompt, and Arc Triage sorts feedback
- **Member export**: take your list with you at any time

## Pricing
- Free: free forever, 1 waitlist, 1 community, 100 Arc Triage requests/month and unlimited members
- Basic: $10/month, 5 waitlists, 1 community, boards, API and MCP, 500 Arc Triage requests/month
- Business: $30/month, unlimited waitlists, custom domain, no Rocko branding, 1,500 Arc Triage requests/month

## Links
- Website: ${SITE_URL}/
- Product: ${SITE_URL}/product
- Pricing: ${SITE_URL}/pricing
- Documentation: ${SITE_URL}/docs
`;

/**
 * The JSON-LD graph for a public route. Exported so the client can keep the
 * in-page structured data in sync after client-side navigation.
 */
export function seoGraphFor(requestUrl: string): object | null {
  const path = getPath(requestUrl);
  let hostname: string | undefined;
  try {
    hostname = new URL(requestUrl, "http://localhost").hostname;
  } catch {
    hostname = undefined;
  }
  const resolved = routeMetaFor(path, hostname);
  if (!resolved || !resolved.indexable) return null;
  return structuredData(resolved.path, resolved, resolved.canonical);
}

const STACK_HOSTS = new Set<string>([
  STACK_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  LEGACY_LAUNCHBOARD_HOST,
]);

const STACK_ICON_LINKS = [
  '<link rel="icon" type="image/svg+xml" href="/stack-favicon.svg?v=3" />',
  '<link rel="icon" href="/stack-favicon.ico?v=3" />',
  '<link rel="icon" type="image/png" sizes="16x16" href="/stack-favicon-16.png?v=3" />',
  '<link rel="icon" type="image/png" sizes="32x32" href="/stack-favicon-32.png?v=3" />',
  '<link rel="icon" type="image/png" sizes="48x48" href="/stack-favicon-48.png?v=3" />',
  '<link rel="icon" type="image/png" sizes="64x64" href="/stack-favicon.png?v=3" />',
  '<link rel="apple-touch-icon" sizes="180x180" href="/stack-apple-touch-icon.png" />',
].join("\n  ");

/** True when the request is served by the WaitBase product, by host or path. */
function isStackRequest(requestUrl: string): boolean {
  try {
    const url = new URL(requestUrl, "http://localhost");
    if (STACK_HOSTS.has(url.hostname.toLowerCase())) return true;
    return (
      url.pathname === "/devbase" ||
      url.pathname.startsWith("/devbase/") ||
      url.pathname === "/stack" ||
      url.pathname.startsWith("/stack/") ||
      /^\/(?:launchboard|waitline)(?:\/|$)/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/** Give WaitBase pages their own favicon, tile image and browser chrome colour. */
function applyStackChrome(html: string): string {
  html = html.replace(
    /<link\b[^>]*\brel="(?:shortcut icon|icon|apple-touch-icon|mask-icon)"[^>]*>\s*/gi,
    "",
  );
  html = html.replace("</head>", `  ${STACK_ICON_LINKS}\n</head>`);
  html = setMeta(html, "name", "theme-color", "#2E933C");
  html = setMeta(html, "name", "msapplication-TileColor", "#2E933C");
  html = setMeta(html, "name", "msapplication-TileImage", "/stack-mstile-150x150.png");
  html = setMeta(html, "name", "application-name", "WaitBase");
  html = setMeta(html, "name", "apple-mobile-web-app-title", "WaitBase");
  html = setMeta(html, "property", "og:site_name", "WaitBase");
  html = html.replace('href="/site.webmanifest"', 'href="/stack-site.webmanifest"');
  return html;
}

function injectRouteMeta(html: string, requestUrl: string): string {
  const path = getPath(requestUrl);
  let hostname: string | undefined;
  try {
    hostname = new URL(requestUrl, "http://localhost").hostname;
  } catch {
    hostname = undefined;
  }
  const resolved = routeMetaFor(path, hostname);

  if (resolved && resolved.indexable) {
    html = setTitle(html, resolved.title);
    html = setMeta(html, "name", "description", resolved.description);
    html = setCanonical(html, resolved.canonical);
    html = setMeta(html, "property", "og:title", resolved.title);
    html = setMeta(html, "property", "og:description", resolved.description);
    html = setMeta(html, "property", "og:url", resolved.canonical);
    html = setMeta(html, "property", "og:site_name", SITE_NAME);
    html = setMeta(html, "property", "og:image", IMAGE_URL);
    html = setMeta(html, "property", "og:image:alt", IMAGE_ALT);
    html = setMeta(html, "name", "twitter:title", resolved.title);
    html = setMeta(html, "name", "twitter:description", resolved.description);
    html = setMeta(html, "name", "twitter:url", resolved.canonical);
    html = setMeta(html, "name", "twitter:image", IMAGE_URL);
    html = setRobots(html, "index, follow");
    html = setJsonLd(html, structuredData(resolved.path, resolved, resolved.canonical));
    html = setMarkdownSibling(html, resolved.path === "/" ? LANDING_MARKDOWN : null);
    html = setMarkdownAlternate(
      html,
      agentMarkdownFor(resolved.path) ? markdownUrlFor(resolved.path) : null,
    );
    html = setAgentContent(
      html,
      agentHtmlFor(resolved.path) ?? simpleAgentContent(resolved.title, resolved.description),
    );
    return html;
  }

  if (resolved && !resolved.indexable) {
    // Utility and placeholder routes: keep a real title, but stay out of the
    // index and drop marketing structured data.
    html = setTitle(html, resolved.title);
    html = setMeta(html, "name", "description", resolved.description);
    html = setCanonical(html, resolved.canonical);
    html = setRobots(html, "noindex, nofollow");
    html = setJsonLd(html, null);
    html = setMarkdownSibling(html, null);
    html = setMarkdownAlternate(html, null);
    html = setAgentContent(html, simpleAgentContent(resolved.title, resolved.description));
    return html;
  }

  // Unknown paths render the not-found page; keep them out of the index and
  // give them a neutral title instead of inheriting the landing page's.
  html = setTitle(html, "Page Not Found | Rocko");
  html = setMeta(html, "name", "description", "This page could not be found on Rocko.");
  html = setCanonical(html, `${SITE_URL}${path.startsWith("/") ? path : "/"}`);
  html = setRobots(html, "noindex, nofollow");
  html = setJsonLd(html, null);
  html = setMarkdownSibling(html, null);
  html = setMarkdownAlternate(html, null);
  html = setAgentContent(
    html,
    simpleAgentContent("Page Not Found | Rocko", "This page could not be found on Rocko."),
  );
  return html;
}

export function injectMeta(html: string, requestUrl: string): string {
  const output = injectRouteMeta(html, requestUrl);
  return isStackRequest(requestUrl) ? applyStackChrome(output) : output;
}
