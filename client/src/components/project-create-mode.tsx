import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";

export type CreateProjectMode = "arc" | "manual";

export function ProjectCreateModeRow({
  title,
  description,
  onClick,
  leading,
}: {
  title: string;
  description: string;
  onClick: () => void;
  leading?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-[hsl(var(--surface-subtle))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35"
    >
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium leading-tight text-fg-strong">
          {title}
        </span>
        <span className="mt-1 block text-[12px] leading-[1.55] text-fg-muted">{description}</span>
      </span>
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center text-fg-faint transition-all duration-150 group-hover:translate-x-0.5 group-hover:text-fg-strong"
      >
        <ArrowRight size={15} strokeWidth={1.75} />
      </span>
    </button>
  );
}
