/**
 * Section header, mono index + label, big title, optional subtext.
 * Shared by the landing page and the other marketing pages.
 */
import { cn } from "@/lib/utils";

export function SectionHead({
  index,
  label,
  title,
  titleTail,
  titleTailNewLine = false,
  titleTailClassName,
  subtitle,
}: {
  index?: string;
  label?: string;
  title: string;
  titleTail?: string;
  titleTailNewLine?: boolean;
  titleTailClassName?: string;
  subtitle?: string;
}) {
  return (
    <div>
      {(index || label) && (
        <div className="flex items-center gap-2.5">
          {index && <span className="font-mono text-[12px] text-fg-faint">[{index}]</span>}
          {label && (
            <span className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-fg-muted">
              {label}
            </span>
          )}
        </div>
      )}
      <h2 className="mt-5 font-display text-[25px] sm:text-[31px] md:text-[36px] font-normal leading-[1.08] tracking-[-0.01em] text-balance text-foreground">
        {title}
        {titleTail &&
          (titleTailNewLine ? (
            <span
              className={cn(
                "mt-1 block text-[0.6em] leading-[1.5] text-[hsl(var(--stone-ink))]",
                titleTailClassName,
              )}
            >
              {titleTail}
            </span>
          ) : (
            <>
              {" "}
              <span
                className={cn(
                  "text-[0.6em] leading-[1.5] text-[hsl(var(--stone-ink))]",
                  titleTailClassName,
                )}
              >
                {titleTail}
              </span>
            </>
          ))}
      </h2>
      {subtitle && (
        <p className="mt-4 max-w-[560px] text-[16.5px] md:text-[18px] font-normal leading-[1.65] text-pretty text-foreground">
          {subtitle}
        </p>
      )}
    </div>
  );
}
