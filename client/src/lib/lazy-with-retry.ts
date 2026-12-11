import { lazy, type ComponentType } from "react";

/**
 * `React.lazy` with one automatic reload when a code-split chunk can't be
 * fetched. This happens when a long-lived tab holds a stale module graph (Vite
 * dev HMR) or after a deploy replaces hashed chunks. A single reload clears the
 * failure; a session flag stops reload loops when the server is genuinely down.
 */
const RELOAD_FLAG = "waitimo:chunk-reload";

const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading chunk \d+ failed/i;

/** True when an error is a stale/missing code-split chunk rather than app logic. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return CHUNK_ERROR.test(message);
}

/**
 * Reload the page once per session to pick up a fresh module graph. Returns
 * false when a reload already happened (so callers can surface the error page
 * instead of looping when the server is genuinely unreachable).
 */
export function reloadForStaleChunk(): boolean {
  try {
    if (sessionStorage.getItem(RELOAD_FLAG) === "1") return false;
    sessionStorage.setItem(RELOAD_FLAG, "1");
  } catch {
    /* Storage can be unavailable in private modes. */
  }
  window.location.reload();
  return true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory()
      .then((module) => {
        // A successful chunk load means the app is healthy again.
        try {
          sessionStorage.removeItem(RELOAD_FLAG);
        } catch {
          /* Storage can be unavailable in private modes. */
        }
        return module;
      })
      .catch((error: unknown) => {
        if (isChunkLoadError(error)) reloadForStaleChunk();
        throw error;
      }),
  );
}
