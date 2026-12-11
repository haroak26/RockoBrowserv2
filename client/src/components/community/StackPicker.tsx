import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { cn } from "@/lib/utils";

export function StackPicker({
  value,
  tags,
  tagColors,
  onChange,
  className,
}: {
  value: string;
  tags: string[];
  tagColors: Record<string, string>;
  onChange: (tag: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  if (tags.length === 0) return null;

  return (
    <div className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Choose a tag"
        title="Choose a tag"
        className="inline-flex h-7 max-w-[180px] items-center gap-1.5 rounded-full bg-surface-hover px-2.5 text-[12px] font-medium text-fg-muted transition-colors hover:bg-surface-hover-strong hover:text-foreground max-md:h-[32px]"
      >
        <span
          aria-hidden
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: tagColors[value] ?? "hsl(var(--fg-faint))" }}
        />
        <span className="min-w-0 truncate">{value || "Tag"}</span>
        <ChevronDown
          size={13}
          strokeWidth={2}
          className={cn(
            "shrink-0 text-fg-muted transition-transform duration-200",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <>
          <OpenDropdownBackdrop onClick={() => setOpen(false)} />
          <OpenDropdownMenu align="right" className="min-w-[190px]">
            {tags.map((option) => (
              <OpenDropdownItem
                key={option}
                selected={option === value}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: tagColors[option] ?? "hsl(var(--fg-faint))",
                    }}
                  />
                  <span className="truncate">{option}</span>
                </span>
              </OpenDropdownItem>
            ))}
          </OpenDropdownMenu>
        </>
      )}
    </div>
  );
}
