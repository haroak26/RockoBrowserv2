import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { OBJECT_URL_PREFIX, blobPathname, uploadBlob, isObjectStorageConfigured } from "../blob-storage";

/**
 * Derives a default project avatar without asking the user for an upload:
 * the company's favicon when a domain is provided, otherwise a deterministic
 * color tile with the workspace initials. Both are stored in object storage so
 * the result is a normal `logoUrl`.
 */

const FETCH_TIMEOUT_MS = 8000;
const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 2;

const FALLBACK_COLORS = [
  "#284B63",
  "#355C7D",
  "#3D6B8C",
  "#4A7C8C",
  "#2F6E6A",
  "#3C6E47",
  "#6B5B95",
  "#7D5A50",
];

const HOSTNAME_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  const value = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!value || !HOSTNAME_RE.test(value)) return null;
  return value;
}

export function projectInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const raw = (words.length >= 2 ? `${words[0][0]}${words[1][0]}` : words[0]?.slice(0, 1) ?? "W").toUpperCase();
  return raw.replace(/[^A-Z0-9]/g, "") || "W";
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function buildInitialsAvatarSvg(name: string): string {
  const initials = projectInitials(name);
  const color = FALLBACK_COLORS[hashString(name.trim().toLowerCase()) % FALLBACK_COLORS.length];
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">',
    `<rect width="128" height="128" fill="${color}"/>`,
    '<text x="64" y="66" text-anchor="middle" dominant-baseline="middle" ',
    'font-family="Inter, Helvetica, Arial, sans-serif" font-size="52" font-weight="600" fill="#ffffff">',
    initials,
    "</text>",
    "</svg>",
  ].join("");
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  return false;
}

function isPrivateIpv6(address: string): boolean {
  const value = address.toLowerCase().split("%")[0];
  if (value === "::" || value === "::1") return true;
  // IPv4-mapped (::ffff:127.0.0.1) and NAT64 (64:ff9b::) embed an IPv4 address.
  const mapped = value.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateIpv4(mapped[1]);
  const first = value.split(":")[0];
  if (first.startsWith("fc") || first.startsWith("fd")) return true;
  if (first.startsWith("fe8") || first.startsWith("fe9") || first.startsWith("fea") || first.startsWith("feb")) return true;
  if (first.startsWith("ff")) return true;
  if (value.startsWith("2001:db8")) return true;
  return false;
}

function isPublicIp(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !isPrivateIpv4(address);
  if (version === 6) return !isPrivateIpv6(address);
  return false;
}

/** Blocks SSRF: every address the hostname resolves to must be public. */
async function assertPublicHost(hostname: string): Promise<boolean> {
  if (isIP(hostname)) return isPublicIp(hostname);
  try {
    const records = await lookup(hostname, { all: true, verbatim: true });
    if (records.length === 0) return false;
    return records.every((record) => isPublicIp(record.address));
  } catch {
    return false;
  }
}

function sameSite(hostname: string, base: string): boolean {
  return hostname === base || hostname.endsWith(`.${base}`);
}

async function readCapped(res: Response, maxBytes: number, stopAt?: string): Promise<Buffer | null> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  const decoder = stopAt ? new TextDecoder("utf-8") : null;
  let text = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        // HTML only needs the head: keep what we read instead of discarding
        // the whole page when a site inlines a huge amount of CSS or JSON.
        if (stopAt) break;
        return null;
      }
      chunks.push(Buffer.from(value));
      // Pages can be megabytes; the head is all we need for favicon and
      // metadata, so stop as soon as it closes instead of reading the body.
      if (decoder && stopAt) {
        text += decoder.decode(value, { stream: true });
        const at = text.toLowerCase().indexOf(stopAt);
        if (at !== -1) break;
      }
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks);
}

/**
 * GETs a URL only when it stays on the expected site (subdomains allowed) and
 * resolves to public addresses. Redirects are followed manually so each hop is
 * re-validated. Returns null on any failure — callers fall back to initials.
 */
async function safeGet(
  url: string,
  baseDomain: string,
  maxBytes: number,
  stopAt?: string,
): Promise<{ body: Buffer; contentType: string } | null> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || parsed.port) return null;
    if (!sameSite(parsed.hostname, baseDomain)) return null;
    if (!(await assertPublicHost(parsed.hostname))) return null;

    let res: Response;
    try {
      res = await fetch(parsed.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5",
          "accept-language": "en-US,en;q=0.9",
          "user-agent": "RockoArc/1.0 (+https://askrocko.com)",
        },
      });
    } catch {
      return null;
    }

    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => {});
      const location = res.headers.get("location");
      if (!location) return null;
      try {
        current = new URL(location, parsed).toString();
      } catch {
        return null;
      }
      continue;
    }
    if (!res.ok) return null;

    const body = await readCapped(res, maxBytes, stopAt);
    if (!body || body.byteLength === 0) return null;
    return { body, contentType: (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() };
  }
  return null;
}

export type ImageKind = { ext: string; contentType: string };

export function sniffImage(body: Buffer, contentType: string): ImageKind | null {
  const magic = body.subarray(0, 12);
  if (magic[0] === 0x89 && magic[1] === 0x50 && magic[2] === 0x4e && magic[3] === 0x47) {
    return { ext: "png", contentType: "image/png" };
  }
  if (magic[0] === 0xff && magic[1] === 0xd8 && magic[2] === 0xff) {
    return { ext: "jpg", contentType: "image/jpeg" };
  }
  if (magic.subarray(0, 4).toString("ascii") === "GIF8") {
    return { ext: "gif", contentType: "image/gif" };
  }
  if (magic.subarray(0, 4).toString("ascii") === "RIFF" && magic.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ext: "webp", contentType: "image/webp" };
  }
  if (magic[0] === 0x00 && magic[1] === 0x00 && magic[2] === 0x01 && magic[3] === 0x00) {
    return { ext: "ico", contentType: "image/x-icon" };
  }
  // Content-type is only trusted when it also names a raster type we support.
  const allowed: Record<string, ImageKind> = {
    "image/png": { ext: "png", contentType: "image/png" },
    "image/jpeg": { ext: "jpg", contentType: "image/jpeg" },
    "image/gif": { ext: "gif", contentType: "image/gif" },
    "image/webp": { ext: "webp", contentType: "image/webp" },
    "image/x-icon": { ext: "ico", contentType: "image/x-icon" },
    "image/vnd.microsoft.icon": { ext: "ico", contentType: "image/x-icon" },
  };
  return allowed[contentType] ?? null;
}

function linkAttribute(tag: string, attr: string): string | null {
  const match = tag.match(new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  if (!match) return null;
  return match[1] ?? match[2] ?? null;
}

export function iconHrefFromHtml(html: string): string | null {
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  const candidates: string[] = [];
  for (const tag of linkTags) {
    const rel = linkAttribute(tag, "rel")?.toLowerCase() ?? "";
    if (!rel.includes("icon")) continue;
    const href = linkAttribute(tag, "href");
    // Query separators are usually entity-encoded in HTML attributes.
    if (href) candidates.push(href.replace(/&amp;/gi, "&").replace(/&#0?38;/g, "&"));
  }
  return candidates.find((href) => /\.(png|jpe?g|gif|webp|ico)(\?|#|$)/i.test(href)) ?? candidates[0] ?? null;
}

/**
 * SSRF-safe GET of a site's homepage HTML. Returns null when the host is not
 * public, the request fails, or the response is not HTML.
 */
export async function fetchSiteHtml(domain: string): Promise<string | null> {
  const page = await safeGet(`https://${domain}/`, domain, MAX_HTML_BYTES, "</head>");
  if (!page) return null;
  const html = page.body.toString("utf8");
  const isHtml =
    page.contentType.includes("html") ||
    page.contentType.includes("xhtml") ||
    /^\s*<(?:!doctype html|html)/i.test(html.slice(0, 256));
  return isHtml ? html : null;
}

/**
 * Fetches the site's favicon. Pass the already-fetched homepage `html` to skip
 * a second request; omit it to fetch the homepage here.
 */
export async function fetchFavicon(
  domain: string,
  html?: string,
): Promise<ImageKind & { body: Buffer } | null> {
  const direct = await safeGet(`https://${domain}/favicon.ico`, domain, MAX_IMAGE_BYTES);
  if (direct) {
    const kind = sniffImage(direct.body, direct.contentType);
    if (kind) return { ...kind, body: direct.body };
  }

  const pageHtml = html ?? (await fetchSiteHtml(domain));
  if (!pageHtml) return null;
  const href = iconHrefFromHtml(pageHtml);
  if (!href) return null;

  let iconUrl: URL;
  try {
    iconUrl = new URL(href, `https://${domain}/`);
  } catch {
    return null;
  }
  const icon = await safeGet(iconUrl.toString(), domain, MAX_IMAGE_BYTES);
  if (!icon) return null;
  const kind = sniffImage(icon.body, icon.contentType);
  return kind ? { ...kind, body: icon.body } : null;
}

/**
 * SSRF-safe fetch of any public image URL. Workspace logos live on object
 * storage rather than the workspace's own domain, so unlike `safeGet` there is no
 * site to pin to — every hop still has to be https and resolve to public IPs.
 */
export async function fetchPublicImage(
  url: string,
): Promise<(ImageKind & { body: Buffer }) | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port) return null;
  const result = await safeGet(parsed.toString(), parsed.hostname, MAX_IMAGE_BYTES);
  if (!result) return null;
  const kind = sniffImage(result.body, result.contentType);
  return kind ? { ...kind, body: result.body } : null;
}

/** SSRF-safe GET of a public text asset such as a stylesheet. */
export async function fetchTextAsset(
  url: string,
  maxBytes = MAX_HTML_BYTES,
): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port) return null;
  const result = await safeGet(parsed.toString(), parsed.hostname, maxBytes);
  return result ? result.body.toString("utf8") : null;
}

/** True when the logo already lives in the workspace logo namespace. */
export function isStoredProjectLogoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  let pathname = blobPathname(url);
  if (!pathname) {
    try {
      const parsed = new URL(url, "https://local.invalid");
      pathname = parsed.pathname.startsWith(OBJECT_URL_PREFIX)
        ? parsed.pathname.slice(OBJECT_URL_PREFIX.length)
        : null;
    } catch {
      return false;
    }
  }
  return Boolean(pathname?.startsWith("project-logos/"));
}

/**
 * Copies a remote logo (an autofill favicon) into object storage so project
 * pages never depend on the source site's availability or hotlink policy.
 * Returns the original URL only when storage is not configured at all.
 */
export async function persistRemoteProjectLogo(input: {
  projectId: string;
  url: string;
}): Promise<string | null> {
  if (!input.url) return null;
  if (isStoredProjectLogoUrl(input.url)) return input.url;
  if (!isObjectStorageConfigured()) return input.url;

  const image = await fetchPublicImage(input.url).catch(() => null);
  if (!image) return null;

  try {
    const { url } = await uploadBlob({
      pathname: `project-logos/${input.projectId}-${Date.now()}.${image.ext}`,
      body: image.body,
      contentType: image.contentType,
    });
    return url;
  } catch (err) {
    console.error(
      "[project-logo] failed to copy autofill logo:",
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * Uploads a default logo for the workspace and returns its blob URL. Returns
 * null when object storage is unavailable so callers can leave `logoUrl` empty.
 */
export async function deriveProjectLogo(input: {
  projectId: string;
  name: string;
  domain?: string | null;
}): Promise<string | null> {
  if (!isObjectStorageConfigured()) return null;
  const domain = normalizeDomain(input.domain);

  let image: (ImageKind & { body: Buffer }) | null = null;
  if (domain) {
    image = await fetchFavicon(domain).catch(() => null);
  }

  try {
    if (image) {
      const { url } = await uploadBlob({
        pathname: `project-logos/${input.projectId}-${Date.now()}.${image.ext}`,
        body: image.body,
        contentType: image.contentType,
      });
      return url;
    }
    const svg = buildInitialsAvatarSvg(input.name);
    const { url } = await uploadBlob({
      pathname: `project-logos/${input.projectId}-${Date.now()}.svg`,
      body: svg,
      contentType: "image/svg+xml",
    });
    return url;
  } catch (err) {
    console.error("[project-logo] failed to store default avatar:", err instanceof Error ? err.message : err);
    return null;
  }
}
