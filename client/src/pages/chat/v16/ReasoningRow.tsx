import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ReasoningView } from "./turnMachine";

function seconds(value?: number): string {
  if (!value || value < 1_000) return "a moment";
  return `${Math.max(1, Math.round(value / 1_000))}s`;
}

export function ReasoningRow({
  reasoning,
  defaultOpen = false,
}: {
  reasoning: ReasoningView;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const hasText = reasoning.text.trim().length > 0;
  if (!hasText && !reasoning.active) return null;
  return (
    <li className="list-none">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="group ml-8 flex min-h-[28px] w-[calc(100%-2rem)] items-center gap-1.5 rounded-[6px] py-0.5 text-left text-[11px] leading-none text-[var(--rocko-faint)] transition-colors hover:text-[var(--rocko-mid)]"
      >
        <span>
          {reasoning.active
            ? "Thinking"
            : `Thought for ${seconds(reasoning.durationMs)}`}
        </span>
        {hasText && (
          <ChevronDown
            className={cn(
              "size-3 transition-transform duration-300 ease-spring",
              open && "rotate-180",
            )}
            strokeWidth={2}
          />
        )}
      </button>
      {open && hasText && (
        <div className="marco-reasoning-scroll ml-8 mt-1 max-h-[260px] overflow-y-auto rounded-[8px] bg-[var(--rocko-hover-fill)] px-3 py-2 font-mono text-[11.5px] leading-[1.65] text-[var(--rocko-mid)]">
          <p className="whitespace-pre-wrap">{reasoning.text}</p>
        </div>
      )}
    </li>
  );
}
