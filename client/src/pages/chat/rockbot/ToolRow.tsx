import { memo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RockbotToolView } from "./turnMachine";
import { secondsLabel } from "./labels";
import { toolDetail, toolHeadline } from "./toolDisplay";

export const ToolRow = memo(function ToolRow({ tool }: { tool: RockbotToolView }) {
  const [open, setOpen] = useState(tool.status === "error");
  const output = tool.output?.trim();
  const duration = secondsLabel(tool.durationMs);
  const hasBody = Boolean(output || tool.savedPath || tool.artifacts?.length);
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="group flex min-h-[30px] w-full min-w-0 items-start gap-1.5 rounded-[6px] pb-1 pt-[4px] text-left transition-colors hover:bg-[var(--rocko-hover-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
      >
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-[13px] leading-[1.5]",
              tool.status === "error"
                ? "text-[var(--rocko-danger-text)]"
                : "text-[var(--rocko-mid)]",
            )}
          >
            {tool.label ?? toolHeadline(tool)}
          </span>
          {toolDetail(tool) && (
            <span className="mt-0.5 block truncate text-[11.5px] leading-[1.4] text-[var(--rocko-faint)]">
              {toolDetail(tool)}
            </span>
          )}
        </span>
        {tool.truncated && (
          <span className="mt-[5px] shrink-0 text-[9.5px] font-medium uppercase tracking-[0.04em] text-[var(--rocko-warning-text)]">
            trimmed
          </span>
        )}
        {duration ? (
          <span className="mt-[3px] shrink-0 text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
            {duration}
          </span>
        ) : null}
        {hasBody && (
          <ChevronDown
            aria-hidden
            className={cn(
              "mt-[3px] size-3.5 shrink-0 text-[var(--rocko-ghost)] transition-transform duration-300 ease-spring",
              open && "rotate-180",
            )}
            strokeWidth={2}
          />
        )}
      </button>
      {open && hasBody && (
        <div className="mt-1 min-w-0 space-y-1.5">
          {output && (
            <pre
              className={cn(
                "max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-[var(--rocko-hover-fill)] px-3 py-2 text-[11.5px] leading-[1.55] [overflow-wrap:anywhere]",
                tool.status === "error"
                  ? "text-[var(--rocko-danger-text)]"
                  : "text-[var(--rocko-mid)]",
              )}
            >
              {output}
            </pre>
          )}
          {tool.savedPath && (
            <p className="break-words text-[10.5px] text-[var(--rocko-faint)] [overflow-wrap:anywhere]">
              Full output saved to {tool.savedPath}
            </p>
          )}
          {tool.artifacts && tool.artifacts.length > 0 && (
            <p className="text-[11px] text-[var(--rocko-mid)]">
              Delivered {tool.artifacts.map((file) => file.display_name).join(", ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
});
