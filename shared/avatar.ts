const DEFAULT_AVATAR_BASE = "https://api.dicebear.com/10.x/waves/svg";
const DEFAULT_AVATAR_BACKGROUNDS = ["3b5bdb", "0ea5e9", "059669", "d97706", "dc2626"];

/**
 * Deterministic DiceBear "waves" avatar for an account that never uploaded a
 * picture. Product users seed it with their username, so the same person keeps
 * the same avatar everywhere.
 */
export function defaultAvatarUrl(seed: string): string {
  const value = seed.trim().toLowerCase() || "waitimo";
  return `${DEFAULT_AVATAR_BASE}?seed=${encodeURIComponent(value)}&backgroundColor=${DEFAULT_AVATAR_BACKGROUNDS.join(",")}&backgroundType=solid`;
}

/** True when the URL is one of the generated DiceBear avatars, not an upload. */
export function isGeneratedAvatarUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith("https://api.dicebear.com/10.x/");
}
