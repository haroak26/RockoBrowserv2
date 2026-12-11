import type { ComponentType, LazyExoticComponent } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";

/**
 * The real product previews, keyed by feature id. Each preview draws actual
 * app components (waitlist page, settings, subscribers table, charts…) scaled
 * into a 16:10 screen, so marketing surfaces can show the product itself
 * instead of redrawn approximations. Chunks load lazily on first render.
 */

type PreviewLoader = () => Promise<{ default: ComponentType }>;

const LOADERS: Record<string, PreviewLoader> = {
  "signup-pages": () => import("./previews/SignupPreview"),
  branding: () => import("./previews/BrandingPreview"),
  referrals: () => import("./previews/ReferralsPreview"),
  "double-opt-in": () => import("./previews/SubscribersPreview"),
  analytics: () => import("./previews/AnalyticsPreview"),
  community: () => import("./previews/CommunityPreview"),
};

export const FEATURE_PREVIEWS: Record<
  string,
  LazyExoticComponent<ComponentType>
> = Object.fromEntries(
  Object.entries(LOADERS).map(([id, load]) => [id, lazyWithRetry(load)]),
);

/**
 * Warm every preview chunk so switching between features is instant instead
 * of flashing the Suspense skeleton. Safe to call repeatedly: the module
 * graph caches each import.
 */
export function preloadFeaturePreviews() {
  for (const load of Object.values(LOADERS)) {
    void load().catch(() => {
      /* The lazy component surfaces load failures when it actually mounts. */
    });
  }
}
