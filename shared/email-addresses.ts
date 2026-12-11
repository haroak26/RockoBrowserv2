/**
 * Project sending addresses for the Rocko member mail domain.
 *
 * Every project gets one address derived from its immutable slug, e.g.
 * `acme-beta@askrocko.site`. Waitlist and community mail share the address;
 * only the display name differs. The domain is verified in Resend.
 */

export const DEFAULT_WAITLISTS_MAIL_DOMAIN = "askrocko.site";

/**
 * Rocko's own mail. Account, security, billing and team messages always come
 * from this subdomain so a subscriber can tell them apart from the mail their
 * own project sends, and so nothing system-side is ever mistaken for the
 * marketing apex domain.
 *
 * NOTE: this must stay in sync with the domain verified in Resend. Resend
 * rejects sends from unverified domains with a 403 validation_error, which
 * silently breaks signup verification, password reset and 2FA. The verified
 * domain is currently `systems.askrocko.com`.
 */
export const DEFAULT_SYSTEM_MAIL_DOMAIN = "systems.askrocko.com";
export const DEFAULT_SYSTEM_MAIL_ADDRESS = `noreply@${DEFAULT_SYSTEM_MAIL_DOMAIN}`;

export type ProjectMailKind = "waitlist" | "community";

/** Keeps a slug safe for the local part of an address. */
export function projectMailLocalPart(slug: string | null | undefined): string {
  return String(slug ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export function projectMailAddress(
  slug: string | null | undefined,
  domain: string = DEFAULT_WAITLISTS_MAIL_DOMAIN,
): string | null {
  const local = projectMailLocalPart(slug);
  const host = domain.trim().toLowerCase();
  if (!local || !host) return null;
  return `${local}@${host}`;
}

export function projectMailFromName(projectName: string | null | undefined, kind: ProjectMailKind): string {
  const base = String(projectName ?? "").trim() || "Rocko";
  return kind === "community" ? `${base} Community` : `${base} Waitlist`;
}
