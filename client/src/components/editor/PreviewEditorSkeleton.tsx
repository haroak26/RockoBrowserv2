import { PageSpinner } from "@/components/AppSpinner";
import { cn } from "@/lib/utils";

/** Loading state for the preview editors. */
export function PreviewEditorSkeleton({ className }: { className?: string }) {
  return (
    <PageSpinner
      label="Loading editor…"
      className={cn("h-full min-h-[360px] bg-page", className)}
    />
  );
}
