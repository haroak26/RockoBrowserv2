/** Handles are public, lowercase and limited to letters, numbers and `_`. */
export const HANDLE_PATTERN = /^[a-z0-9_]{3,24}$/;

/** Drop anything the server will not accept while the user types. */
export function normalizeHandle(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24);
}

/**
 * The placeholder handle shown on first open. Mirrors the server's signup
 * fallback so existing and new accounts land on the same suggestion.
 */
export function handleFromEmail(email?: string | null): string {
  const base = (email?.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  if (base.length >= 3) return base;
  return `${base || "user"}user`.slice(0, 24);
}
