import { PageSpinner } from "@/components/AppSpinner";
import { AppLayout } from "@/components/AppLayout";
import { DelayedFallback } from "@/components/DelayedFallback";

/**
 * Cold-cache shell. The navigation paints immediately; the content spinner is
 * held back for a beat so a fast auth/workspace lookup never flashes it.
 */
export function AppShellSkeleton() {
  return (
    <AppLayout>
      <DelayedFallback>
        <PageSpinner
          label="Loading workspace…"
          showLabel={false}
          className="h-full min-h-[320px]"
        />
      </DelayedFallback>
    </AppLayout>
  );
}

export default AppShellSkeleton;
