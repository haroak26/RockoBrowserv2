import { z } from "zod";

/**
 * Deliverability results produced after a member verifies their email with the
 * 6-digit code. The checks run silently on the server and never send the member
 * another message.
 */
export const EMAIL_HEALTH_STATUSES = [
  "deliverable",
  "risky",
  "disposable",
  "undeliverable",
  "unknown",
] as const;

export type EmailHealth = (typeof EMAIL_HEALTH_STATUSES)[number];

/** Public data found for a member's address by the open-source enrichment pass. */
export type EmailEnrichment = {
  displayName?: string | null;
  company?: string | null;
  role?: string | null;
  provider?: string | null;
  location?: string | null;
  avatarUrl?: string | null;
  website?: string | null;
  githubUrl?: string | null;
  twitterUrl?: string | null;
  free?: boolean;
  roleAccount?: boolean;
  checkedAt?: string;
};

export type AudienceSettings = {
  /** Run the silent MX + SMTP deliverability pass after a member verifies. */
  checkDeliverability: boolean;
  /** Refuse disposable addresses when someone submits a waitlist form. */
  blockDisposable: boolean;
  /** Surface suspicious (catch-all, role, greylisted) results as risky. */
  flagRisky: boolean;
  /** Enrich members with public profile data using the open-source package. */
  enrichProfiles: boolean;
  /** Let enriched names replace names members entered themselves. */
  overwriteEnrichment: boolean;
};

export const DEFAULT_AUDIENCE_SETTINGS: AudienceSettings = {
  checkDeliverability: true,
  blockDisposable: true,
  flagRisky: true,
  enrichProfiles: true,
  overwriteEnrichment: false,
};

export function normalizeAudienceSettings(raw: unknown): AudienceSettings {
  const source =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const bool = (key: keyof AudienceSettings) =>
    typeof source[key] === "boolean"
      ? (source[key] as boolean)
      : DEFAULT_AUDIENCE_SETTINGS[key];
  return {
    checkDeliverability: bool("checkDeliverability"),
    blockDisposable: bool("blockDisposable"),
    flagRisky: bool("flagRisky"),
    enrichProfiles: bool("enrichProfiles"),
    overwriteEnrichment: bool("overwriteEnrichment"),
  };
}

export const audienceSettingsPatchSchema = z
  .object({
    checkDeliverability: z.boolean().optional(),
    blockDisposable: z.boolean().optional(),
    flagRisky: z.boolean().optional(),
    enrichProfiles: z.boolean().optional(),
    overwriteEnrichment: z.boolean().optional(),
  })
  .strict();
