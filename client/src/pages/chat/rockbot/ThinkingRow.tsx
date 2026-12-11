import { memo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RockbotThinkingView } from "./turnMachine";

function thoughtDuration(value?: number): string {
  return `${Math.max(1, Math.round((value ?? 0) / 1_000))}s`;
}

export const ThinkingRow = memo(function ThinkingRow({
  thinking,
}: {
  thinking: RockbotThinkingView;
}) {
  const [open, setOpen] = useState(false);
  const text = thinking.text.trim();
  if (!text && !thinking.streaming) return null;
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="group flex min-h-[30px] w-full min-w-0 items-start gap-1.5 rounded-[6px] pb-1 pt-[4px] text-left text-[13px] leading-[1.5] text-[var(--rocko-mid)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
      >
        <span className="min-w-0 flex-1">
          {thinking.streaming
            ? "Thinking…"
            : `Thought for ${thoughtDuration(thinking.durationMs)}`}
        </span>
        {text && (
          <ChevronDown
            className={cn(
              "mt-[3px] size-3.5 shrink-0 text-[var(--rocko-ghost)] transition-transform duration-300 ease-spring",
              open && "rotate-180",
            )}
            strokeWidth={2}
          />
        )}
      </button>
      {open && text && (
        <div className="mt-1 max-h-[260px] overflow-y-auto rounded-[8px] bg-[var(--rocko-hover-fill)] px-3 py-2 text-[13px] leading-[1.65] text-[var(--rocko-mid)]">
          <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</p>
        </div>
      )}
    </div>
  );
});
