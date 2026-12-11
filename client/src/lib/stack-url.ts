import {
  LEGACY_LAUNCHBOARD_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  STACK_HOST,
} from "@shared/host";

/** True when the app is served from the standalone Stack deployment. */
export function isStackHost(hostname?: string): boolean {
  const host = (
    hostname ?? (typeof window === "undefined" ? "" : window.location.hostname)
  ).toLowerCase();
  return (
    host === STACK_HOST ||
    host === LEGACY_STACK_HOST ||
    host === LEGACY_WAITLINE_HOST ||
    host === LEGACY_LAUNCHBOARD_HOST
  );
}

/**
 * WaitBase paths omit the `/devbase` prefix on the standalone host:
 * `devbase.askrocko.com/home` vs `askrocko.com/devbase/home`.
 */
export function stackPath(path = ""): string {
  const suffix = path && !path.startsWith("/") ? `/${path}` : path;
  return isStackHost() ? suffix || "/" : `/devbase${suffix}`;
}
