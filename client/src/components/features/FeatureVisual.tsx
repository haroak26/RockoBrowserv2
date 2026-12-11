import { Suspense } from "react";
import { FEATURE_PREVIEWS } from "./preview-map";

/**
 * Feature visuals for the marketing Features page.
 *
 * Each feature opens the real product UI (the actual waitlist page, settings
 * primitives, referral link, subscribers list, analytics cards and community
 * page) scaled inside a plain bordered panel, the same 12px card surface the
 * app itself uses, so the marketing and product never drift apart.
 */

/** Matches the 16:10 screen so there is no layout shift while a chunk loads. */
function PreviewSkeleton() {
  return (
    <div
      className="w-full animate-pulse bg-surface-muted"
      style={{ aspectRatio: "16 / 10" }}
    />
  );
}

export function FeatureVisual({ id }: { id: string }) {
  const Preview = FEATURE_PREVIEWS[id];
  if (!Preview) return null;

  return (
    <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
      <Suspense fallback={<PreviewSkeleton />}>
        <Preview />
      </Suspense>
    </div>
  );
}
