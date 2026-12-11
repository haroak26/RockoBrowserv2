import {
  fetchFavicon,
  fetchSiteHtml,
  fetchTextAsset,
  iconHrefFromHtml,
  normalizeDomain,
  type ImageKind,
} from "./project-logo";
import { normalizeHexColor } from "@shared/color";

/**
 * Reads a product website and turns it into project onboarding details:
 * name, tagline, description and favicon. Everything is best-effort — callers
 * fall back to manual entry when a site cannot be read.
 *
 * All network access goes through project-logo's SSRF-safe fetchers: HTTPS
 * only, public addresses only, capped bodies. Pages stay on the site; brand
 * tokens may come from stylesheets hosted on a public CDN.
 */

const MAX_NAME = 80;
const MAX_TAGLINE = 120;
const MAX_DESCRIPTION = 600;
const MAX_STYLESHEETS = 12;
const MAX_CSS_BYTES = 256 * 1024;
const MIN_BRAND_SCORE = 50;

type BrandCandidate = { color: string; score: number };

export type StoredFavicon = ImageKind & { body: Buffer };

export type SiteMetadata = {
  domain: string;
  name: string;
  tagline: string | null;
  description: string | null;
  brandColor: string | null;
  logo: StoredFavicon | null;
  /** Remote favicon URL, used when the image could not be copied to storage. */
  faviconUrl: string | null;
};

export type ParsedSiteMetadata = {
  name: string | null;
  tagline: string | null;
  description: string | null;
  brandColor: string | null;
  faviconHref: string | null;
};

function codePoint(value: string, radix: number): string {
  const parsed = Number.parseInt(value, radix);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 0x10ffff) return "";
  return String.fromCodePoint(parsed);
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(hex, 16))
    .replace(/&#(\d+);/g, (_, dec: string) => codePoint(dec, 10))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncate(value: string | null, max: number): string | null {
  const collapsed = value ? collapse(value) : "";
  if (!collapsed) return null;
  if (collapsed.length <= max) return collapsed;
  const cut = collapsed.slice(0, max - 1);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > max * 0.6 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

/**
 * Reads an attribute value, respecting the quote character so apostrophes and
 * quotes of the other kind survive (`content="Tom & Jerry's Tool"`).
 */
function attribute(tag: string, attr: string): string | null {
  const match = tag.match(new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  if (!match) return null;
  return match[1] ?? match[2] ?? "";
}

/** Reads a `<meta>` tag by its `name` or `property` attribute. */
function metaContent(html: string, key: string): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = attribute(tag, "(?:property|name)")?.trim().toLowerCase();
    if (name !== key) continue;
    const content = attribute(tag, "content");
    if (content) {
      const decoded = collapse(decodeEntities(content));
      if (decoded) return decoded;
    }
  }
  return null;
}

function pageTitle(html: string): string | null {
  const raw = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  if (!raw) return null;
  return collapse(decodeEntities(raw)) || null;
}

function metaContents(html: string, key: string): string[] {
  const values: string[] = [];
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = attribute(tag, "(?:property|name)")?.trim().toLowerCase();
    if (name !== key) continue;
    const content = attribute(tag, "content");
    if (!content) continue;
    const decoded = collapse(decodeEntities(content));
    if (decoded) values.push(decoded);
  }
  return values;
}

function styleBlocks(html: string): string {
  return [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((match) => match[1])
    .join("\n");
}

function colorToRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16) / 255,
    Number.parseInt(hex.slice(3, 5), 16) / 255,
    Number.parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

function isBrandLike(hex: string): boolean {
  const [r, g, b] = colorToRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return false;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  return saturation >= 0.18 && lightness > 0.06 && lightness < 0.94;
}

function isNearWhite(hex: string): boolean {
  const [r, g, b] = colorToRgb(hex);
  return (r + g + b) / 3 > 0.92;
}

function cssColor(raw: string): string | null {
  const match = raw.match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\([^)]*\)/i);
  if (!match) return null;
  const value = match[0];
  const direct = normalizeHexColor(value);
  if (direct) return direct;

  const rgb = value.match(
    /rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
  );
  if (!rgb) return null;
  if (rgb[4] !== undefined) {
    const alpha = rgb[4].endsWith("%")
      ? Number.parseFloat(rgb[4]) / 100
      : Number.parseFloat(rgb[4]);
    if (!Number.isFinite(alpha) || alpha < 1) return null;
  }
  const channels = rgb.slice(1, 4).map((part) => Number.parseInt(part, 10));
  if (channels.some((part) => !Number.isFinite(part) || part < 0 || part > 255)) return null;
  return `#${channels.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

function brandVariableScore(name: string): number {
  const value = name.replace(/^--/, "").toLowerCase();
  const hasBrand = value.includes("brand");
  const hasPrimary = value.includes("primary");
  const hasAccent = value.includes("accent");
  if (!hasBrand && !hasPrimary && !hasAccent) return 0;

  let score = hasBrand ? 60 : hasPrimary ? 45 : 35;
  if (/^(?:color-)?brand(?:-color)?$/.test(value)) score = 100;
  else if (/^(?:color-)?primary(?:-color)?$/.test(value)) score = 80;
  else if (/^(?:color-)?accent(?:-color)?$/.test(value)) score = 70;

  const ramp = value.match(/(?:^|[-_])(\d{2,3})(?:a?)$/);
  if (ramp) {
    const step = Number.parseInt(ramp[1], 10);
    if (step >= 400 && step <= 600) score = Math.max(score, 88 - Math.abs(500 - step) / 10);
    else if (step >= 300 && step < 400) score = Math.max(score, 64);
    else score = Math.max(score, 38);
  }
  if (/(?:-bg|-background)$/.test(value)) score += 12;
  if (
    /(?:-text|-foreground|-border|-ring|-shadow|-surface|-subtle|-muted|-light|-lighter|-disabled)/.test(
      value,
    )
  ) {
    score -= 30;
  }
  return Math.max(score, 1);
}

function brandCandidatesFromCss(css: string): BrandCandidate[] {
  const candidates: BrandCandidate[] = [];
  for (const match of css.matchAll(/(--[a-z0-9_-]+)\s*:\s*([^;{}]{1,120})/gi)) {
    const score = brandVariableScore(match[1]);
    if (score <= 0) continue;
    const color = cssColor(match[2]);
    if (!color) continue;
    candidates.push({ color, score });
  }
  return candidates;
}

function bestBrandCandidateFromCss(css: string): BrandCandidate | null {
  let best: BrandCandidate | null = null;
  for (const candidate of brandCandidatesFromCss(css)) {
    if (!best || candidate.score > best.score) best = candidate;
  }
  return best;
}

function maskIconColor(html: string): string | null {
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const rel = (attribute(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("mask-icon")) continue;
    const color = normalizeHexColor(attribute(tag, "color"));
    if (color) return color;
  }
  return null;
}

function brandColorFrom(html: string): string | null {
  const inline = bestBrandCandidateFromCss(styleBlocks(html));
  if (inline && inline.score >= MIN_BRAND_SCORE) return inline.color;

  const mask = maskIconColor(html);
  if (mask && !isNearWhite(mask)) return mask;

  for (const key of ["theme-color", "msapplication-tilecolor"]) {
    const values = metaContents(html, key)
      .map((value) => normalizeHexColor(value))
      .filter((value): value is string => Boolean(value));
    const brand = values.find((value) => isBrandLike(value));
    if (brand) return brand;
  }

  return null;
}

function stylesheetUrls(html: string, domain: string): string[] {
  const urls: string[] = [];
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const rel = (attribute(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    const as = (attribute(tag, "as") ?? "").toLowerCase();
    if (!rel.includes("stylesheet") && as !== "style") continue;
    const href = attribute(tag, "href");
    if (!href) continue;
    try {
      const url = new URL(href, `https://${domain}/`);
      if (url.protocol !== "https:") continue;
      const value = url.toString();
      if (!urls.includes(value)) urls.push(value);
    } catch {
      // Ignore malformed stylesheet links.
    }
  }
  return urls;
}

function stylesheetPriority(url: string): number {
  const name = (url.split("/").pop() ?? "").toLowerCase();
  if (/layout|global|theme|tokens|variables|root|base/.test(name)) return 0;
  if (/app|main|index|style|site/.test(name)) return 1;
  return 2;
}

async function fetchStylesheetBrand(
  html: string,
  domain: string,
): Promise<BrandCandidate | null> {
  const urls = stylesheetUrls(html, domain)
    .sort((a, b) => stylesheetPriority(a) - stylesheetPriority(b))
    .slice(0, MAX_STYLESHEETS);
  if (urls.length === 0) return null;

  const stylesheets = await Promise.all(
    urls.map((url) => fetchTextAsset(url, MAX_CSS_BYTES).catch(() => null)),
  );

  let best: BrandCandidate | null = null;
  for (const css of stylesheets) {
    if (!css) continue;
    const candidate = bestBrandCandidateFromCss(css);
    if (candidate && (!best || candidate.score > best.score)) best = candidate;
  }
  return best;
}

const GENERIC_HEADLINES = new Set([
  "home",
  "homepage",
  "index",
  "login",
  "log in",
  "sign in",
  "signin",
  "sign up",
  "signup",
  "register",
  "welcome",
  "untitled",
]);

function normalizeBrand(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "Acme — Launch faster" becomes ["Acme", "Launch faster"]. */
function titleParts(value: string): string[] {
  return collapse(value)
    .split(/\s+[|·—–-]\s+/)
    .map((part) => collapse(part))
    .filter(Boolean);
}

/** "Acme — Launch faster" becomes "Acme"; keeps the title when unclear. */
function cleanTitle(value: string): string {
  const cleaned = collapse(value);
  const head = titleParts(cleaned)[0] ?? "";
  return head.length >= 2 ? head : cleaned;
}

/**
 * The site's headline is its title without the brand: "Acme — Launch faster"
 * yields "Launch faster" and "Northwind | The waitlist tool" yields
 * "The waitlist tool". Descriptions are never used here — they belong in the
 * description field.
 */
function headlineFrom(value: string | null, name: string | null): string | null {
  if (!value) return null;
  const brand = name ? normalizeBrand(name) : "";
  // "Acme" is still the brand when the site name is "Acme Inc".
  const isBrand = (part: string) => {
    const normalized = normalizeBrand(part);
    if (!brand || !normalized) return false;
    return normalized === brand || (normalized.length >= 3 && brand.startsWith(normalized));
  };
  for (const part of titleParts(value)) {
    if (isBrand(part)) continue;
    if (GENERIC_HEADLINES.has(part.toLowerCase())) continue;
    // A single-part title may lead with "Acme:" or "Acme -" instead of
    // separating the brand into its own part.
    const stripped = name
      ? collapse(part.replace(new RegExp(`^${escapeRegExp(name)}\\s*[:|\\-–—]\\s*`, "i"), ""))
      : part;
    const headline = stripped || part;
    if (headline.length < 2) continue;
    if (isBrand(headline)) continue;
    return headline;
  }
  return null;
}

/** "my-cool-app.com" becomes "My Cool App". */
function domainName(domain: string): string {
  const label = domain.split(".")[0] ?? domain;
  const words = label.split(/[-_]+/).filter(Boolean);
  const name = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  return name || domain;
}

function resolveFaviconUrl(
  href: string | null,
  domain: string,
  favicon: StoredFavicon | null,
): string | null {
  if (href) {
    try {
      return new URL(href, `https://${domain}/`).toString();
    } catch {
      // Fall through to the conventional path below.
    }
  }
  return favicon ? `https://${domain}/favicon.ico` : null;
}

/** Pure HTML parsing, exported so the heuristics can be unit tested. */
export function parseSiteMetadata(html: string): ParsedSiteMetadata {
  const siteName = metaContent(html, "og:site_name");
  const ogTitle = metaContent(html, "og:title");
  const ogDescription = metaContent(html, "og:description");
  const metaDescription = metaContent(html, "description");
  const rawTitle = pageTitle(html);

  const name = siteName ?? (ogTitle ? cleanTitle(ogTitle) : rawTitle ? cleanTitle(rawTitle) : null);

  // The tagline is the site's headline (its title minus the brand), never its
  // description — otherwise both fields would receive the same copy.
  const headline = headlineFrom(ogTitle, name) ?? headlineFrom(rawTitle, name);

  return {
    name: truncate(name, MAX_NAME),
    tagline: truncate(headline, MAX_TAGLINE),
    description: truncate(metaDescription ?? ogDescription, MAX_DESCRIPTION),
    brandColor: brandColorFrom(html),
    faviconHref: iconHrefFromHtml(html),
  };
}

export async function inspectSite(input: string): Promise<SiteMetadata | null> {
  const domain = normalizeDomain(input);
  if (!domain) return null;

  const html = await fetchSiteHtml(domain);
  if (!html) return null;

  const parsed = parseSiteMetadata(html);
  const fallback = domainName(domain);
  const name = parsed.name ?? (fallback.length >= 2 ? fallback : domain);
  const [favicon, externalBrand] = await Promise.all([
    fetchFavicon(domain, html).catch(() => null),
    fetchStylesheetBrand(html, domain).catch(() => null),
  ]);
  const inlineBrand = bestBrandCandidateFromCss(styleBlocks(html));
  const cssBrand =
    [inlineBrand, externalBrand]
      .filter(
        (candidate): candidate is BrandCandidate =>
          candidate !== null && candidate.score >= MIN_BRAND_SCORE,
      )
      .sort((a, b) => b.score - a.score)[0] ?? null;

  return {
    domain,
    name: truncate(name, MAX_NAME) ?? name,
    tagline: parsed.tagline,
    description: parsed.description,
    brandColor: cssBrand?.color ?? parsed.brandColor,
    logo: favicon,
    faviconUrl: resolveFaviconUrl(parsed.faviconHref, domain, favicon),
  };
}
