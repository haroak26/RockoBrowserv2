/**
 * Reads the CSRF token from `document.cookie`.
 *
 * After the session and CSRF cookies moved to the shared `.askrocko.com` domain
 * a browser can hold both the old host-only cookie and the new domain cookie
 * under the same name. Browsers send the older cookie first, so the last value
 * is the live one (and the one the server prefers).
 */
export function readCsrfToken(): string | null {
  let token: string | null = null;
  for (const part of document.cookie.split(";")) {
    const equals = part.indexOf("=");
    if (equals === -1) continue;
    if (part.slice(0, equals).trim() !== "XSRF-TOKEN") continue;
    token = decodeURIComponent(part.slice(equals + 1).trim());
  }
  return token;
}
