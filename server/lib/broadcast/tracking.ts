import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const UNSUBSCRIBE_PATH = /\/unsubscribe(?:[?#]|$)/i;
const FALLBACK_SECRET = randomBytes(32).toString("hex");

function clickSecret(): string {
  return (
    process.env.BROADCAST_TRACKING_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    FALLBACK_SECRET
  );
}

/** Signs the link target so a tracking URL cannot be turned into an open redirect. */
function clickSignature(token: string, href: string): string {
  return createHmac("sha256", clickSecret())
    .update(`${token}\n${href}`)
    .digest("base64url");
}

export const TRANSPARENT_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
  "base64",
);

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function broadcastOpenUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/api/public/broadcasts/open?t=${encodeURIComponent(token)}`;
}

export function broadcastClickUrl(
  baseUrl: string,
  token: string,
  href: string,
): string {
  return `${baseUrl.replace(/\/+$/, "")}/api/public/broadcasts/click?t=${encodeURIComponent(
    token,
  )}&url=${encodeURIComponent(href)}&sig=${encodeURIComponent(
    clickSignature(token, href),
  )}`;
}

export function verifyBroadcastClickSignature(
  token: string,
  href: string,
  signature: string,
): boolean {
  if (!token || !href || !signature) return false;
  const expected = Buffer.from(clickSignature(token, href));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Adds an open pixel and wraps every external link in the click tracker. */
export function instrumentBroadcastEmail(
  html: string,
  baseUrl: string,
  token: string,
): string {
  const withTrackedLinks = html.replace(/href="([^"]+)"/g, (match, rawHref: string) => {
    const href = rawHref.replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(href)) return match;
    if (UNSUBSCRIBE_PATH.test(href)) return match;
    if (href.includes("/api/public/broadcasts/")) return match;
    const tracked = broadcastClickUrl(baseUrl, token, href);
    return `href="${escapeAttribute(tracked)}"`;
  });

  const pixel = `<img src="${escapeAttribute(
    broadcastOpenUrl(baseUrl, token),
  )}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0" />`;

  return /<\/body>/i.test(withTrackedLinks)
    ? withTrackedLinks.replace(/<\/body>/i, `${pixel}</body>`)
    : `${withTrackedLinks}${pixel}`;
}
