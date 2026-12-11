import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { prefetchRoute, prefetchRouteData } from "@/lib/route-preload";
import { useProject } from "@/contexts/project-context";

/**
 * Starts a route's chunk as soon as the pointer or keyboard focus reaches a
 * link. On mobile the same happens on touch-down, just before the browser
 * commits the navigation. Deduplicated inside the prefetch module.
 *
 * The same gesture also warms the destination's primary query so the page
 * renders from cache instead of showing a spinner. The project id lives in a
 * ref so the listeners are installed once for the life of the shell.
 */
export function RoutePrefetcher() {
  const queryClient = useQueryClient();
  const { activeProjectId } = useProject();
  const projectIdRef = useRef(activeProjectId);
  projectIdRef.current = activeProjectId;

  useEffect(() => {
    const warm = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      const href = anchor?.getAttribute("href");
      if (!href) return;
      prefetchRoute(href);
      prefetchRouteData(queryClient, href, projectIdRef.current);
    };

    document.addEventListener("pointerover", warm, true);
    document.addEventListener("pointerdown", warm, true);
    document.addEventListener("focusin", warm, true);
    return () => {
      document.removeEventListener("pointerover", warm, true);
      document.removeEventListener("pointerdown", warm, true);
      document.removeEventListener("focusin", warm, true);
    };
  }, [queryClient]);

  return null;
}
