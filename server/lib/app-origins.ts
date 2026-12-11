import {
  AUTH_ORIGIN,
  LEGACY_LAUNCHBOARD_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  STACK_HOST,
} from "@shared/host";

function addOrigin(
  origins: Set<string>,
  value: string | null | undefined,
): void {
  if (!value) return;
  const trimmed = value.trim();
  if (!trimmed) return;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const url = new URL(withScheme);
    origins.add(url.origin);
    if (!url.hostname.startsWith("www.")) {
      origins.add(`${url.protocol}//www.${url.hostname}`);
    }
  } catch {
    // Ignore malformed entries rather than locking everyone out.
  }
}

/**
 * Browser origins allowed to call product auth and the internal admin API.
 *
 * Cloudflare Pages proxies customer and workspace hosts to this API while
 * forwarding their Origin, so only origins the platform owns may create
 * product sessions. Replit publishes its deployment domains — including
 * linked custom domains — in `REPLIT_DOMAINS`; without them every admin
 * sign-in on a published Replit URL fails with "This endpoint is only
 * available on the app domain." `REPLIT_DEV_DOMAIN` covers workspace previews.
 */
export function allowedAppOrigins(
  env: NodeJS.ProcessEnv = process.env,
): Set<string> {
  const origins = new Set<string>();
  addOrigin(origins, env.PUBLIC_URL);
  addOrigin(origins, AUTH_ORIGIN);
  // Haroak-owned app domain (admin and product auth are served there too).
  addOrigin(origins, "https://haroak.com");
  addOrigin(origins, `https://${STACK_HOST}`);
  addOrigin(origins, `https://${LEGACY_STACK_HOST}`);
  addOrigin(origins, `https://${LEGACY_WAITLINE_HOST}`);
  addOrigin(origins, `https://${LEGACY_LAUNCHBOARD_HOST}`);
  for (const value of (env.APP_ORIGINS ?? "").split(",")) addOrigin(origins, value);
  addOrigin(
    origins,
    env.REPLIT_DEV_DOMAIN ? `https://${env.REPLIT_DEV_DOMAIN}` : null,
  );
  for (const value of (env.REPLIT_DOMAINS ?? "").split(",")) {
    addOrigin(origins, value);
  }
  return origins;
}
