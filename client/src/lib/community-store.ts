/**
 * Legacy localStorage community store.
 *
 * Drafts and published pages live in the database now (see
 * `community-api.ts`). This module only reads the old localStorage draft so
 * the editor can migrate it to the API on first load, then drops the key.
 */

import {
  defaultCommunityConfig,
  normalizeCommunityConfig,
  slugifyCommunityName,
  type CommunityConfig,
} from "@shared/community";

const DRAFT_KEY = "waitimo:community-draft";

type LegacyStored = {
  name?: string;
  slug?: string;
  status?: string;
  publishedAt?: string | null;
  config?: unknown;
};

export type LegacyCommunityDraft = {
  name: string;
  slug: string;
  config: CommunityConfig;
};

/** Returns a usable legacy draft, or null when there is nothing to migrate. */
export function readLegacyCommunityDraft(): LegacyCommunityDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LegacyStored;
    const config = normalizeCommunityConfig(parsed.config, parsed.name ?? "Your community");
    const name = String(parsed.name || config.name);
    return {
      name,
      slug: String(parsed.slug || slugifyCommunityName(name)),
      config: { ...config, sections: { ...defaultCommunityConfig(name).sections, ...config.sections } },
    };
  } catch {
    return null;
  }
}

export function clearLegacyCommunityDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DRAFT_KEY);
    window.localStorage.removeItem("waitimo:community-pages");
  } catch {
    // Ignore, nothing to clear.
  }
}
