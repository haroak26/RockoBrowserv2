import { EMAIL_MARK_PNG_BASE64 } from "./email-mark-data";
import { fetchPublicImage } from "./lib/project-logo";

/**
 * The Rocko mark for transactional email.
 *
 * System mail references the mark as `cid:waitimo-mark@waitimo` and every send
 * attaches the bytes below as an inline (Content-ID) attachment. Embedded
 * images are part of the message, so Gmail and Outlook mobile render them even
 * when remote images are blocked — which is exactly where the previous hosted
 * URL showed nothing. The hosted `https://<PUBLIC_URL>/email-mark.png` remains
 * the remote fallback when a client blocks embedded images.
 *
 * When an operator sets `WAITIMO_EMAIL_LOGO_URL`, system mail uses that URL
 * directly and no attachment is added, so a custom logo keeps working.
 *
 * The PNG is `client/public/email-mark.png`, generated from the current Rocko
 * symbol by `scripts/generate-email-mark.py`; the base64 copy in
 * `email-mark-data.ts` is produced by `npm run email:mark` and checked against
 * the file in tests.
 */

/** Reference used in the HTML and as the attachment's Content-ID. */
export const WAITIMO_EMAIL_MARK_CID = "waitimo-mark@waitimo";

/** Inline image attachment for providers that support Content-ID. */
export type EmailAttachment = {
  filename: string;
  /** Base64-encoded bytes. */
  content: string;
  contentType: string;
  contentId: string;
  /** Hosted URL used when a transport cannot send inline images. */
  fallbackUrl?: string;
};

/** An operator-configured absolute logo URL, or null when the built-in mark is used. */
export function customEmailLogoUrl(): string | null {
  const custom = (process.env.WAITIMO_EMAIL_LOGO_URL || "").trim();
  return /^https?:\/\//i.test(custom) ? custom : null;
}

/** Hosted fallback URL for the built-in mark. */
export function waitimoEmailLogo(appUrl?: string): string {
  const custom = customEmailLogoUrl();
  if (custom) return custom;
  const base = (appUrl ?? process.env.PUBLIC_URL ?? "https://askrocko.com").replace(/\/+$/, "");
  return `${base}/email-mark.png`;
}

/**
 * The `src` system mail should use: the CID reference by default, the custom
 * URL when one is configured. Resolved on every call so env changes take
 * effect without a restart.
 */
export function waitimoEmailMarkSrc(_appUrl?: string): string {
  return customEmailLogoUrl() ?? `cid:${WAITIMO_EMAIL_MARK_CID}`;
}

/** The inline attachment to send alongside CID-referencing HTML, if any. */
export function waitimoEmailMarkAttachment(): EmailAttachment | null {
  if (customEmailLogoUrl()) return null;
  return {
    filename: "waitimo-mark.png",
    content: EMAIL_MARK_PNG_BASE64,
    contentType: "image/png",
    contentId: WAITIMO_EMAIL_MARK_CID,
    fallbackUrl: waitimoEmailLogo(),
  };
}

/** True when the HTML references the built-in mark via CID. */
export function hasEmailMarkCid(html: string): boolean {
  return html.includes(`cid:${WAITIMO_EMAIL_MARK_CID}`);
}

/* ── Workspace logo ───────────────────────────────────────────────────────── */

/**
 * The project's own logo for mail sent as the workspace. Same trick as the
 * Rocko mark: raster bytes are attached inline and referenced by CID, with
 * the hosted URL as the fallback for transports that cannot embed. SVGs are
 * skipped — mail clients do not render them, so those senders keep the accent
 * square and brand name instead of a blank image.
 */
export type ProjectEmailMark = {
  /** `cid:` reference when the bytes are attached, otherwise the hosted URL. */
  src: string;
  attachment: EmailAttachment | null;
};

const PROJECT_LOGO_CACHE_TTL_MS = 10 * 60_000;
const PROJECT_LOGO_CACHE_LIMIT = 50;
const projectLogoCache = new Map<string, { at: number; mark: ProjectEmailMark | null }>();

function projectLogoContentId(url: string): string {
  let hash = 2166136261;
  for (let i = 0; i < url.length; i += 1) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `project-logo-${(hash >>> 0).toString(36)}@waitimo`;
}

export async function resolveProjectEmailMark(
  logoUrl: string | null | undefined,
  baseUrl?: string | null,
): Promise<ProjectEmailMark | null> {
  const raw = (logoUrl ?? "").trim();
  if (!raw) return null;
  // Uploads are stored as root-relative `/api/objects/...` URLs; make them
  // absolute against the deployment's public base before fetching or mailing.
  const url = /^https:\/\//i.test(raw)
    ? raw
    : /^\/[^/]/.test(raw) && baseUrl
      ? `${baseUrl.replace(/\/+$/, "")}${raw}`
      : "";
  if (!/^https:\/\//i.test(url)) return null;
  // SVG is the one format inboxes refuse; fall back to the wordmark instead.
  if (/\.svg(\?|#|$)/i.test(url)) return null;

  const cached = projectLogoCache.get(url);
  if (cached && Date.now() - cached.at < PROJECT_LOGO_CACHE_TTL_MS) return cached.mark;

  let mark: ProjectEmailMark;
  const image = await fetchPublicImage(url).catch(() => null);
  if (image) {
    const contentId = projectLogoContentId(url);
    mark = {
      src: `cid:${contentId}`,
      attachment: {
        filename: `logo.${image.ext}`,
        content: image.body.toString("base64"),
        contentType: image.contentType,
        contentId,
        fallbackUrl: url,
      },
    };
  } else {
    // Could not inline the bytes; let the client try the hosted URL.
    mark = { src: url, attachment: null };
  }

  if (projectLogoCache.size >= PROJECT_LOGO_CACHE_LIMIT) projectLogoCache.clear();
  projectLogoCache.set(url, { at: Date.now(), mark });
  return mark;
}
