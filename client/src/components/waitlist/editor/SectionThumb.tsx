import { cn } from "@/lib/utils";
import type { WaitlistSectionType } from "@shared/waitlist";

/**
 * Small wireframe previews for the section picker, one sketch per block type,
 * drawn (not rendered) like the template thumbnails so the picker stays light.
 * Everything is a span so the cards can stay real buttons.
 */
export function SectionThumb({
  type,
  accent = "#2E933C",
  className,
}: {
  type: WaitlistSectionType;
  accent?: string;
  className?: string;
}) {
  const strong = "block rounded-full bg-foreground/70";
  const soft = "block rounded-full bg-foreground/15";
  const faint = "block rounded-full bg-foreground/10";
  const frame = "rounded-[4px] border border-[hsl(var(--border))]";

  return (
    <span className={cn("block h-full w-full overflow-hidden", className)} aria-hidden="true">
      {type === "text" && (
        <span className="flex h-full flex-col justify-center gap-1.5 px-0.5">
          <span className={cn(strong, "h-[5px] w-2/5")} />
          <span className={cn(soft, "h-[3px] w-full")} />
          <span className={cn(soft, "h-[3px] w-11/12")} />
          <span className={cn(soft, "h-[3px] w-3/5")} />
        </span>
      )}

      {type === "features" && (
        <span className="flex h-full flex-col justify-center gap-1.5 px-0.5">
          <span className={cn(strong, "h-[5px] w-1/3")} />
          <span className="grid flex-1 grid-cols-2 gap-1.5">
            {Array.from({ length: 4 }).map((_, index) => (
              <span key={index} className={cn(frame, "flex flex-col justify-center gap-1 px-1.5")}>
                <span className={cn(soft, "h-[3px] w-3/5")} />
                <span className={cn(faint, "h-[2px] w-4/5")} />
              </span>
            ))}
          </span>
        </span>
      )}

      {type === "steps" && (
        <span className="flex h-full flex-col justify-center gap-2 px-0.5">
          {Array.from({ length: 3 }).map((_, index) => (
            <span key={index} className="flex items-center gap-2">
              <span
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                style={{ background: index === 0 ? accent : "hsl(var(--surface-hover))" }}
              >
                <span className="h-[5px] w-[5px] rounded-full bg-background" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn(soft, "h-[3px] w-2/5")} />
                <span className={cn(faint, "h-[2px] w-3/4")} />
              </span>
            </span>
          ))}
        </span>
      )}

      {type === "faq" && (
        <span className="flex h-full flex-col justify-center gap-1.5 px-0.5">
          {Array.from({ length: 3 }).map((_, index) => (
            <span
              key={index}
              className={cn(frame, "flex items-center justify-between gap-2 px-1.5 py-1.5")}
            >
              <span className={cn(soft, index === 0 ? "w-3/5" : "w-2/5", "h-[3px]")} />
              <span className="relative block h-2.5 w-2.5 shrink-0">
                <span className="absolute left-0 top-1/2 h-[1.5px] w-full -translate-y-1/2 rounded-full bg-foreground/25" />
                <span className="absolute left-1/2 top-0 h-full w-[1.5px] -translate-x-1/2 rounded-full bg-foreground/25" />
              </span>
            </span>
          ))}
        </span>
      )}

      {type === "quote" && (
        <span className="flex h-full flex-col items-center justify-center gap-1.5 px-0.5 text-center">
          <span className="font-display text-[18px] leading-none text-foreground/25">&ldquo;</span>
          <span className={cn(soft, "h-[3px] w-4/5")} />
          <span className={cn(soft, "h-[3px] w-3/5")} />
          <span className={cn(faint, "mt-1 h-[2px] w-1/4")} />
        </span>
      )}

      {type === "stats" && (
        <span className="flex h-full items-center justify-center gap-3 px-0.5">
          {Array.from({ length: 3 }).map((_, index) => (
            <span key={index} className="flex flex-1 flex-col items-center gap-1.5">
              <span className={cn(strong, "h-[7px] w-3/5")} />
              <span className={cn(soft, "h-[3px] w-4/5")} />
            </span>
          ))}
        </span>
      )}

      {type === "testimonials" && (
        <span className="grid h-full grid-cols-2 items-center gap-1.5 px-0.5">
          {Array.from({ length: 2 }).map((_, index) => (
            <span key={index} className={cn(frame, "flex flex-col gap-1 px-1.5 py-1.5")}>
              <span className="flex items-center gap-1.5">
                <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-foreground/15" />
                <span className={cn(soft, "h-[3px] w-2/5")} />
              </span>
              <span className={cn(faint, "h-[2px] w-full")} />
              <span className={cn(faint, "h-[2px] w-4/5")} />
            </span>
          ))}
        </span>
      )}

      {type === "image" && (
        <span className="flex h-full items-center gap-2.5 px-0.5">
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className={cn(strong, "h-[5px] w-4/5")} />
            <span className={cn(soft, "h-[3px] w-full")} />
            <span className={cn(soft, "h-[3px] w-3/4")} />
            <span className={cn(faint, "h-[3px] w-1/2")} />
          </span>
          <span className={cn(frame, "flex h-full w-[38%] items-center justify-center")}>
            <span className="h-3 w-3 rounded-[3px] bg-foreground/15" />
          </span>
        </span>
      )}

      {type === "cta" && (
        <span className="flex h-full flex-col items-center justify-center gap-1.5 px-0.5">
          <span className={cn(strong, "h-[5px] w-1/2")} />
          <span className={cn(soft, "h-[3px] w-3/5")} />
          <span
            className="mt-1 block h-[7px] w-1/4 rounded-[3px]"
            style={{ background: accent }}
          />
        </span>
      )}

      {type === "footer" && (
        <span className="flex h-full flex-col justify-center gap-2 px-0.5">
          <span className="block h-px w-full bg-[hsl(var(--border))]" />
          <span className="flex items-center justify-between">
            <span className={cn(soft, "h-[3px] w-1/5")} />
            <span className="flex items-center gap-1.5">
              <span className={cn(faint, "h-[3px] w-4")} />
              <span className={cn(faint, "h-[3px] w-4")} />
              <span className={cn(faint, "h-[3px] w-4")} />
            </span>
          </span>
        </span>
      )}
    </span>
  );
}
