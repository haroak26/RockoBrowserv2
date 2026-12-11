import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { OpenDropdown } from "@/components/open-dropdown";
import { cn } from "@/lib/utils";

const VIEWPORT_MARGIN = 8;

export type OptionDropdownItem<T extends string> = { value: T; label: string };

/**
 * Generic editor dropdown. Uses the workspace-switcher trigger (OpenDropdown)
 * and portals the menu so settings cards never clip it.
 */
export function OptionDropdown<T extends string>({
  value,
  options,
  onChange,
  disabled,
  placeholder,
  className,
  triggerClassName,
  menuWidth = 200,
  menuAlign = "left",
  renderValue,
  renderOptionLabel,
  "aria-label": ariaLabel,
}: {
  value: T;
  options: OptionDropdownItem<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
  menuWidth?: number;
  menuAlign?: "left" | "right";
  renderValue?: (selected: OptionDropdownItem<T> | undefined) => React.ReactNode;
  renderOptionLabel?: (option: OptionDropdownItem<T>) => React.ReactNode;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.value === value);

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const panelHeight = panelRef.current?.offsetHeight ?? Math.min(options.length * 32 + 8, 320);
    let left = menuAlign === "right" ? rect.right - menuWidth : rect.left;
    if (left + menuWidth > window.innerWidth - VIEWPORT_MARGIN) {
      left = window.innerWidth - menuWidth - VIEWPORT_MARGIN;
    }
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    let top = rect.bottom + 6;
    if (top + panelHeight > window.innerHeight - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, rect.top - panelHeight - 6);
    }
    setPosition({ top, left });
  }, [menuAlign, menuWidth, options.length]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onReflow = () => updatePosition();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, updatePosition]);

  return (
    <div ref={triggerRef} className={cn("relative", className)}>
      <OpenDropdown
        open={open}
        onClick={() => setOpen((prev) => !prev)}
        disabled={disabled}
        value={selected?.label ?? placeholder}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        className={triggerClassName}
      >
        {renderValue ? renderValue(selected) : undefined}
      </OpenDropdown>

      {open && createPortal(
        <div
          ref={panelRef}
          role="listbox"
          aria-label={ariaLabel}
          className="fixed z-[100] flex flex-col gap-1 rounded-[14px] border border-border bg-background p-1 shadow-md"
          style={{ top: position.top, left: position.left, width: menuWidth }}
        >
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-[8px] border-none px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors duration-100",
                option.value === value ? "bg-surface-hover text-foreground" : "text-fg-soft hover:bg-surface-hover",
              )}
            >
              {renderOptionLabel ? (
                renderOptionLabel(option)
              ) : (
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              )}
              {option.value === value && <Check size={13} className="shrink-0 text-fg-muted" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
