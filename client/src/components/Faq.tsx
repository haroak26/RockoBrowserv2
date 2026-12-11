import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Reveal } from "@/components/Reveal";
import { cn } from "@/lib/utils";

export type FaqItem = { q: string; a: string };

/**
 * The shared FAQ block: a sticky section head beside a hairline accordion with
 * mono question numbers. Used by the landing page and pricing so both read
 * exactly the same.
 */
export function FaqSection({
  index,
  label = "FAQ",
  title,
  titleTail,
  titleTailClassName,
  subtitle,
  note,
  items,
  className,
}: {
  index?: string;
  label?: string;
  title: string;
  titleTail?: string;
  titleTailClassName?: string;
  subtitle: string;
  note?: ReactNode;
  items: FaqItem[];
  className?: string;
}) {
  const [open, setOpen] = useState<number | null>(null);

  return (
    <section className={className}>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:gap-16">
        <Reveal>
          <div className="lg:sticky lg:top-24">
            <div className="flex gap-4">
              <span
                aria-hidden="true"
                className="mt-1 h-7 w-[2px] shrink-0 rounded-full bg-brand"
              />
              <div className="min-w-0">
                {(index || label) && (
                  <div className="flex items-center gap-2.5">
                    {index ? <span className="font-mono text-[12px] text-fg-faint">[{index}]</span> : null}
                    {label ? (
                      <span className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-fg-muted">
                        {label}
                      </span>
                    ) : null}
                  </div>
                )}
                <h2
                  className={cn(
                    "font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]",
                    (index || label) && "mt-3",
                  )}
                >
                  {title}
                  {titleTail && (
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
                  )}
                </h2>
                <p className="mt-2.5 max-w-[420px] text-[14px] font-normal leading-[1.65] text-fg-muted md:text-[15px]">
                  {subtitle}
                </p>
                {note ? (
                  <div className="mt-6 text-[13.5px] font-normal leading-[1.7] text-fg-muted">
                    {note}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </Reveal>

        <Reveal delay={0.05}>
          <div className="flex flex-col divide-y divide-[hsl(var(--card-divider))]">
            {items.map(({ q, a }, i) => (
              <div key={q}>
                <button
                  onClick={() => setOpen(open === i ? null : i)}
                  className="group flex w-full cursor-pointer items-start justify-between gap-4 bg-none border-none py-3.5 text-left md:py-4"
                >
                  <span className="flex items-baseline gap-3">
                    <span className="text-[15px] md:text-[16px] font-medium tracking-[-0.01em] text-foreground transition-opacity group-hover:opacity-80">
                      {q}
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-fg-muted transition-transform duration-200 ${open === i ? "rotate-180" : ""}`}
                  />
                </button>
                <div
                  className={`grid transition-all duration-200 ease-out ${open === i ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
                >
                  <div className="overflow-hidden">
                    <p className="pb-4 text-[13.5px] md:text-[14px] font-medium leading-[1.7] text-fg-muted">
                      {a}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
