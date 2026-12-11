import { ArrowLeft } from "lucide-react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Rocket01Icon, UserAdd01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/button";
import { cn } from "@/lib/utils";

export type StageId = "collect" | "live";

export const STAGE_ORDER: StageId[] = ["collect", "live"];

const STAGE_SUMMARY: Record<
  StageId,
  { name: string; short: string; icon: IconSvgElement }
> = {
  collect: {
    name: "Collect",
    short: "Collect signups while the community stays private.",
    icon: UserAdd01Icon,
  },
  live: {
    name: "Live",
    short: "Ship the product and open the community.",
    icon: Rocket01Icon,
  },
};

export function resolveStage(stage: string | null | undefined): StageId {
  return stage === "live" ? "live" : "collect";
}

/**
 * Compact stage cards for the community editor. Collect builds the list; Live
 * ships the product. Same layout as the Stage page, sized for the panel.
 */
export function StageGrid({
  current,
  onMove,
}: {
  current: StageId;
  onMove: (next: StageId) => void;
}) {
  const currentPosition = STAGE_ORDER.indexOf(current);

  return (
    <div className="py-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {STAGE_ORDER.map((stage) => {
          const meta = STAGE_SUMMARY[stage];
          const position = STAGE_ORDER.indexOf(stage);
          const active = stage === current;
          const done = position < currentPosition;
          const isNext = position === currentPosition + 1;

          return (
            <div
              key={stage}
              className={cn(
                "flex h-full flex-col rounded-[10px] p-2.5",
                active
                  ? "bg-[hsl(var(--sidebar-bg))]"
                  : "bg-background",
              )}
            >
              <div className="flex items-start gap-1.5">
                <HugeiconsIcon
                  icon={meta.icon}
                  size={12}
                  strokeWidth={2}
                  className={cn(
                    "mt-[1px] shrink-0",
                    active ? "text-foreground" : "text-fg-muted",
                  )}
                />
                <div className="min-w-0">
                  <p className="truncate text-[11.5px] font-medium leading-tight text-fg-strong">
                    {meta.name}
                  </p>
                  <p className="mt-1 text-[10px] leading-snug text-fg-muted">
                    {meta.short}
                  </p>
                </div>
              </div>

              <div className="mt-auto pt-2">
                {active ? (
                  <span className="inline-flex items-center pl-[18px] text-[10px] font-medium text-fg-muted">
                    Current stage
                  </span>
                ) : done ? (
                  <button
                    type="button"
                    onClick={() => onMove(stage)}
                    className="inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-[10px] font-medium text-fg-muted transition-colors hover:text-foreground"
                  >
                    <ArrowLeft size={9} />
                    Back
                  </button>
                ) : isNext ? (
                  <Button
                    design="pill"
                    size="xs"
                    onClick={() => onMove(stage)}
                    className="w-full px-1 text-[10.5px]"
                  >
                    Go live
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
