import { cn } from "@/lib/utils";
import { RockoWordmark } from "@/components/RockoWordmark";

/*
 * AnimatedLogo, legacy logo slot kept for the Layout `logo` prop. It now
 * renders the Rocko lockup (mark + wordmark) like every other
 * surface; the className still controls size.
 */
export function AnimatedLogo({ className }: { className?: string }) {
  return <RockoWordmark className={cn("h-full", className)} />;
}
