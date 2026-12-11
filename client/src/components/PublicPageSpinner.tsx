import { AppSpinner } from "@/components/AppSpinner";
import { cn } from "@/lib/utils";

export function PublicPageSpinner({
  label = "Loading…",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-dvh items-center justify-center bg-background px-6",
        className,
      )}
    >
      <AppSpinner label={label} size="md" />
    </div>
  );
}
