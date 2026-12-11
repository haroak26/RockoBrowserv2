import React, { useEffect, useLayoutEffect, useRef } from "react";
import { Link } from "wouter";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Writing surface for community insights, rendered inside the app shell so the
 * main navigation stays visible. The article canvas is white and Inter; the
 * commands live in a compact bar anchored to the bottom of the content column.
 */

export function EditorPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background font-sans text-foreground">
      {children}
    </div>
  );
}

export function EditorScroll({ children }: { children: React.ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>;
}

export function EditorHeader({
  title,
  status,
  children,
}: {
  title?: React.ReactNode;
  status?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 p-[18px]">
      {title && (
        <span className="truncate pl-2 text-[14.5px] font-medium tracking-[-0.01em] text-foreground">
          {title}
        </span>
      )}
      {status}
      <div className="ml-auto flex items-center gap-1.5">{children}</div>
    </div>
  );
}

export function EditorCanvas({
  children,
  wide = false,
}: {
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full px-5 pb-40 pt-10 sm:px-6 sm:pt-12",
        wide ? "max-w-[820px]" : "max-w-[700px]",
      )}
    >
      {children}
    </div>
  );
}

/** Borderless textarea that grows with its content, the article canvas. */
export function EditorTextarea({
  value,
  onChange,
  placeholder,
  onBlur,
  autoFocus,
  variant = "body",
  ariaLabel,
  maxLength,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onBlur?: () => void;
  autoFocus?: boolean;
  variant?: "title" | "body";
  ariaLabel?: string;
  maxLength?: number;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  // Layout effect so the resize happens before paint, collapsing to 0px in a
  // passive effect made the text visibly disappear for a frame while typing.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, variant]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      maxLength={maxLength}
      aria-label={ariaLabel}
      placeholder={placeholder}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onBlur}
      className={cn(
        "block w-full resize-none overflow-hidden border-0 bg-transparent p-0 font-sans outline-none placeholder:text-fg-faint focus:outline-none focus-visible:outline-none",
        variant === "title"
          ? "text-[22px] font-semibold leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px]"
          : "text-[16px] font-[450] leading-[1.75] text-fg-soft",
      )}
    />
  );
}

export function EditorLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">{children}</p>
  );
}

export function FloatingToolbar({
  children,
  hint,
}: {
  children: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-40 flex flex-col items-center gap-1.5 px-4">
      <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-border bg-card/95 p-1.5 shadow-floating backdrop-blur">
        {children}
      </div>
      {hint && (
        <p className="pointer-events-auto rounded-full bg-card/90 px-2 py-0.5 text-[11px] font-medium text-fg-subtle">
          {hint}
        </p>
      )}
    </div>
  );
}

export function ToolbarDivider() {
  return <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-border" />;
}

/** Compact flat button for the command bar, no theme tokens. */
export function ToolbarButton({
  children,
  onClick,
  disabled,
  tone = "ghost",
  icon: Icon,
  title,
  type = "button",
}: {
  children?: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: "ghost" | "secondary" | "primary" | "danger";
  icon?: LucideIcon;
  title?: string;
  type?: "button" | "submit";
}) {
  const tones: Record<string, string> = {
    ghost: "text-fg-muted hover:bg-surface-hover hover:text-foreground",
    secondary: "bg-surface-hover text-fg-soft hover:bg-surface-hover-strong",
    primary: "bg-foreground text-background hover:opacity-90",
    danger: "text-destructive hover:bg-destructive/10",
  };
  return (
    <button
      type={type}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40",
        tones[tone],
      )}
    >
      {Icon && <Icon size={14} strokeWidth={2} />}
      {children}
    </button>
  );
}

/** Small metadata pill used for stages on the canvas. */
export function EditorChip({
  active,
  onClick,
  children,
  dotColor,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  dotColor?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors",
        active
          ? "border-transparent bg-foreground text-background"
          : "border-border bg-card text-fg-muted hover:border-border-strong hover:text-foreground",
      )}
    >
      {dotColor && (
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: dotColor }} aria-hidden="true" />
      )}
      {children}
    </button>
  );
}

/** Inline status text, e.g. Saved / Saving… / Unsaved changes. */
export function SaveState({ state }: { state: "saved" | "dirty" | "saving" | "error" }) {
  const map = {
    saved: { label: "All changes saved", color: "text-fg-subtle" },
    dirty: { label: "Unsaved changes", color: "text-warning" },
    saving: { label: "Saving…", color: "text-fg-subtle" },
    error: { label: "Could not save", color: "text-destructive" },
  } as const;
  return <span className={cn("text-[11px] font-medium", map[state].color)}>{map[state].label}</span>;
}
