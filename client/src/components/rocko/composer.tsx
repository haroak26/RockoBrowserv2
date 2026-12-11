import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { RADIUS_PANEL } from "./tokens";

/**
 * The composer shell, generalized from the chat prompt box: hairline border,
 * surface fill, 6px inset with 6px control gap, panel radius with an ambient
 * shadow. The auto-growing textarea keeps the chat metrics (14px/22px,
 * min-h 36px, cap 200px). Use `actions` for trailing controls — brand send
 * buttons must use `IconButton design="brand"` with RADIUS_CONTROL.
 *
 * `design="filled"` drops the border and shadow for a quiet grey prompt box;
 * pair it with `footer` to dock chips and controls beneath the textarea.
 */
export function ComposerBox({
  value,
  onChange,
  onSubmit,
  placeholder,
  disabled = false,
  autoFocus = false,
  minHeight = 36,
  maxHeight = 200,
  design = "outline",
  actions,
  footer,
  above,
  className,
  shellClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Resting textarea height. 58px is the two-line composer. */
  minHeight?: number;
  maxHeight?: number;
  /** `filled` is the borderless light-grey prompt box. */
  design?: "outline" | "filled";
  /** Trailing control cluster inside the shell (send, plus, stop). */
  actions?: React.ReactNode;
  /** Control row docked under the textarea inside the shell. */
  footer?: React.ReactNode;
  /** Content rendered above the shell (attachment chips, hint rows). */
  above?: React.ReactNode;
  className?: string;
  /** Extra shell classes (shape overrides) merged after the base shell. */
  shellClassName?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = `${Math.min(
      Math.max(textarea.scrollHeight, minHeight),
      maxHeight,
    )}px`;
  }, [value, minHeight, maxHeight]);

  return (
    <div className={cn("w-full", className)}>
      {above}
      <div
        className={cn(
          "relative z-40 flex w-full flex-col p-1.5",
          design === "filled"
            ? "bg-[var(--rocko-fill)]"
            : "border border-[var(--rocko-border)] bg-[var(--rocko-surface)] shadow-rocko-ambient",
          RADIUS_PANEL,
          shellClassName,
        )}
      >
        <div className="flex w-full items-end gap-1.5">
          <textarea
            ref={textareaRef}
            value={value}
            rows={1}
            autoFocus={autoFocus}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                onSubmit?.();
              }
            }}
            placeholder={placeholder}
            aria-label={placeholder ?? "Message"}
            style={{ minHeight: `${minHeight}px` }}
            className="max-h-[200px] min-w-0 flex-1 resize-none bg-transparent pl-3 pr-4 py-[7px] text-[14px] leading-[22px] text-[var(--rocko-fg)] outline-none placeholder:text-[var(--rocko-muted)] disabled:cursor-not-allowed"
          />
          {actions && (
            <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
          )}
        </div>
        {footer && (
          <div className="flex w-full items-center gap-1 px-1 pb-1">{footer}</div>
        )}
      </div>
    </div>
  );
}
