import { memo } from "react";
import type { StepStatus } from "@shared/rocko-v16/events";
import { cn } from "@/lib/utils";
import type { StepView } from "./turnMachine";

export function statusDotClass(
  status: StepStatus | "done" | "error" | "running" | "skipped",
): string {
  if (status === "done") return "bg-[var(--rocko-success)]";
  if (status === "error") return "bg-[var(--rocko-danger)]";
  if (status === "skipped" || status === "cancelled") {
    return "bg-[var(--rocko-ghost)]";
  }
  if (status === "awaiting_confirmation" || status === "awaiting_input") {
    return "bg-[var(--rocko-warning)]";
  }
  return "bg-[var(--rocko-mid)]";
}

export const StepRow = memo(function StepRow({ step }: { step: StepView }) {
  const running = step.status === "running";
  const failed = step.status === "error";
  const title =
    !running && step.display.titleDone
      ? step.display.titleDone
      : step.display.title;
  return (
    <div className="min-w-0">
      <p
        className={cn(
          "break-words text-[13px] leading-[1.5] [overflow-wrap:anywhere]",
          failed ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid)]",
        )}
      >
        {title}
      </p>
      {step.display.subtitle && (
        <p className="mt-0.5 line-clamp-2 break-words text-[12px] leading-[1.5] text-[var(--rocko-muted)] [overflow-wrap:anywhere]">
          {step.display.subtitle}
        </p>
      )}
      {step.error && (
        <p className="mt-1 break-words text-[12px] leading-[1.5] text-[var(--rocko-danger-text)] [overflow-wrap:anywhere]">
          {step.error}
        </p>
      )}
    </div>
  );
});
