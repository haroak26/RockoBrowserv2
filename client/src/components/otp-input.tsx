import React, { useRef, useCallback, useState } from "react";
import { cn } from "@/lib/utils";

export interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  length?: number;
  groups?: number[];
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
}

export function OtpInput({
  value,
  onChange,
  onComplete,
  length = 6,
  groups = [3, 3],
  disabled,
  autoFocus,
  placeholder = "000000",
  className,
  inputClassName,
}: OtpInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value.replace(/\D/g, "").slice(0, length);
      onChange(raw);
      if (raw.length === length) {
        onComplete?.(raw);
      }
    },
    [length, onChange, onComplete],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && value.length === length) {
        onComplete?.(value);
      }
    },
    [value, length, onComplete],
  );

  const handleContainerClick = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  const activeIndex = value.length < length ? value.length : -1;
  const groupNodes: React.ReactNode[] = [];
  let offset = 0;

  for (let g = 0; g < groups.length; g++) {
    const digits: React.ReactNode[] = [];
    for (let s = 0; s < groups[g] && offset < length; s += 1) {
      const idx = offset;
      const isActive = focused && !disabled && idx === activeIndex;
      digits.push(
        <span
          key={idx}
          className={cn(
            "flex h-12 min-w-0 flex-1 items-center justify-center rounded-[12px] border bg-[hsl(var(--card-fill))]",
            "text-[20px] font-semibold leading-none tracking-tight",
            "transition-[border-color,box-shadow,color] duration-150",
            "sm:h-[52px]",
            value[idx] ? "border-[hsl(var(--foreground)/0.14)] text-foreground" : "border-[hsl(var(--card-divider))] text-transparent",
            isActive && "border-[hsl(var(--foreground)/0.35)] shadow-[0_0_0_3px_hsl(var(--foreground)/0.06)]",
            disabled && "opacity-60",
          )}
        >
          {isActive ? (
            <span className="h-5 w-px animate-pulse rounded-full bg-foreground" />
          ) : (
            value[idx] ?? ""
          )}
        </span>,
      );
      offset += 1;
    }
    if (digits.length > 0) {
      groupNodes.push(
        <div key={`group-${g}`} className="flex flex-1 items-center gap-1.5 sm:gap-2">
          {digits}
        </div>,
      );
    }
  }

  return (
    <div
      className={cn(
        "relative w-full max-w-[360px] select-none",
        disabled ? "cursor-not-allowed" : "cursor-text",
        className,
      )}
      onClick={handleContainerClick}
    >
      <div className="flex items-center justify-center gap-2.5 sm:gap-3" aria-hidden="true">
        {groupNodes}
      </div>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        enterKeyHint="done"
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        maxLength={length}
        className={cn(
          "absolute inset-0 z-10 h-full w-full rounded-[12px] opacity-0 outline-none",
          disabled ? "cursor-not-allowed" : "cursor-text",
          inputClassName,
        )}
        aria-label="One-time code"
      />
    </div>
  );
}
