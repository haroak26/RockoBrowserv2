import { cn } from "@/lib/utils";

const MARCO_BLUE = "#E86B4C";

/** Rocko's square mark, used on its own in the chat header and auth screens. */
export function MarcoMark({
  size = 28,
  className,
  decorative = false,
}: {
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : "Rocko"}
      className={cn("shrink-0", className)}
    >
      <rect width="32" height="32" rx="9" fill={MARCO_BLUE} />
      <path
        d="M8.5 23V9h3.4l4.1 7 4.1-7h3.4v14h-3.1v-8.6L16 21.2l-4.4-6.8V23H8.5Z"
        fill="#ffffff"
      />
    </svg>
  );
}

/** Mark plus wordmark. `className` scales the text; the mark follows. */
export function MarcoWordmark({
  className,
  markSize = 20,
}: {
  className?: string;
  markSize?: number;
}) {
  return (
    <span className={cn("inline-flex select-none items-center gap-1.5", className)}>
      <MarcoMark size={markSize} decorative />
      <span className="font-semibold tracking-[-0.02em]">Rocko</span>
    </span>
  );
}
