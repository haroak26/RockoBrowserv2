import { cn } from "@/lib/utils";
import type { WaitlistTemplate } from "@shared/waitlist";

/**
 * Small wireframe previews for the template picker. Drawn, not rendered from
 * the real templates, they stay lightweight and never flash.
 */
export function TemplateThumb({
  template,
  accent = "#2E933C",
  className,
}: {
  template: WaitlistTemplate;
  accent?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative h-[58px] w-[88px] shrink-0 overflow-hidden rounded-[6px] border border-[hsl(var(--border))] bg-background",
        className,
      )}
      aria-hidden="true"
    >
      {template === "round" && (
        <div className="flex h-full items-center justify-center p-2" style={{ background: accent }}>
          <div className="w-full rounded-[6px] border border-black/10 bg-white p-2 shadow-sm">
            <span className="block h-[3px] w-8 rounded-full bg-foreground/70" />
            <span className="mt-1.5 block h-[4px] w-4/5 rounded-full bg-foreground/80" />
            <span className="mt-1 block h-[2px] w-3/5 rounded-full bg-foreground/15" />
            <span className="mt-1.5 block h-[7px] w-full rounded-[3px] border border-[hsl(var(--border))]" />
            <span
              className="mt-1 block h-[7px] w-full rounded-[3px]"
              style={{ background: accent }}
            />
          </div>
        </div>
      )}

      {template === "launch" && (
        <div className="h-full p-1.5">
          <div
            className="flex h-full gap-2 rounded-surface rounded-[4px] p-1.5"
            style={{ background: accent }}
          >
            <div className="flex min-w-0 flex-1 flex-col justify-center">
              <span className="h-[4px] w-4/5 rounded-full bg-white/85" />
              <span className="mt-1 h-[4px] w-3/5 rounded-full bg-white/85" />
              <span className="mt-1.5 h-[2px] w-full rounded-full bg-white/40" />
              <span className="mt-1 h-[2px] w-3/4 rounded-full bg-white/40" />
            </div>
            <div className="w-[38px] shrink-0 rounded-[3px] bg-white p-1.5">
              <span className="block h-[6px] rounded-[2px] border border-black/10" />
              <span className="mt-1 block h-[6px] rounded-[2px] border border-black/10" />
              <span className="mt-1 block h-[7px] rounded-[2px]" style={{ background: accent }} />
            </div>
          </div>
        </div>
      )}

      {template === "studio" && (
        <div
          className="flex h-full flex-col justify-center gap-1.5 px-3"
          style={{ background: accent }}
        >
          <span className="h-[2px] w-5 rounded-full bg-white/50" />
          <span className="h-[4px] w-[58px] rounded-full bg-white/90" />
          <span className="h-[4px] w-[42px] rounded-full bg-white/90" />
          <span className="mt-1 h-[2px] w-[64px] rounded-full bg-white/30" />
          <span className="mt-1 h-[8px] w-[38px] rounded-full bg-white" />
        </div>
      )}

      {template === "custom" && (
        <div className="flex h-full flex-col justify-between p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[9px] leading-none text-foreground/50">{"</>"}</span>
            <span className="h-[3px] w-8 rounded-full bg-foreground/20" />
          </div>
          <span className="h-[4px] w-3/4 rounded-full bg-foreground/75" />
          <span className="h-[3px] w-1/2 rounded-full bg-foreground/15" />
          <span className="h-[10px] w-2/3 rounded-[4px]" style={{ background: accent }} />
        </div>
      )}
    </div>
  );
}
