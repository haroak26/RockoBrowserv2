import React from "react";
import { cn } from "@/lib/utils";
import {
  OpenDropdown,
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { MICRO_LABEL } from "./tokens";

export { OpenDropdown, OpenDropdownBackdrop, OpenDropdownItem, OpenDropdownMenu };

/** Keyboard hint chip shown at the right edge of menu rows. */
export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "shrink-0 rounded-[4px] border border-[var(--rocko-line)] bg-[var(--rocko-hover-fill)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--rocko-faint)]",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** Hairline separator inside an open menu. */
export function MenuDivider({ className }: { className?: string }) {
  return <div className={cn("my-1 h-px bg-[var(--rocko-border)]", className)} />;
}

/** Uppercase group label pinned to the top of an open menu. */
export function MenuLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("px-2.5 pb-1 pt-1.5", MICRO_LABEL, className)}>
      {children}
    </div>
  );
}
