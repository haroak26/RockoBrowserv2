import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TextInput, Textarea } from "@/components/text-input";
import { cn } from "@/lib/utils";

/**
 * Small controls shared by the waitlist editor panels. They keep the editor's
 * form language consistent: label on top, token chips where a value maps to a
 * variable, and full-width inputs for anything longer than a word.
 */

type TextInputProps = React.ComponentProps<typeof TextInput>;
type TextareaProps = React.ComponentProps<typeof Textarea>;

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const [slideReady, setSlideReady] = useState(false);

  const measure = useCallback(() => {
    const item = itemRefs.current[value];
    if (!item) {
      setIndicator(null);
      return;
    }
    const next = { left: item.offsetLeft, width: item.offsetWidth };
    setIndicator((previous) =>
      previous && previous.left === next.left && previous.width === next.width
        ? previous
        : next,
    );
  }, [value]);

  useLayoutEffect(() => {
    measure();
    const frame = requestAnimationFrame(() => setSlideReady(true));
    return () => cancelAnimationFrame(frame);
  }, [measure]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  return (
    <div
      ref={listRef}
      role="radiogroup"
      className={cn(
        "relative inline-flex items-center gap-0.5 rounded-[9px] bg-surface-hover p-0.5",
        className,
      )}
    >
      {indicator && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0.5 rounded-[7px] bg-background shadow-floating",
            slideReady &&
              "transition-[left,width] duration-200 ease-out motion-reduce:transition-none",
          )}
          style={{ left: indicator.left, width: indicator.width }}
        />
      )}
      {options.map((option) => (
        <button
          key={option.value}
          ref={(node) => {
            itemRefs.current[option.value] = node;
          }}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "relative z-10 h-7 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
            value === option.value
              ? "text-foreground"
              : "text-fg-muted hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const tokenChipClass =
  "shrink-0 rounded-[5px] border border-[hsl(var(--surface-hover))] bg-surface-hover/60 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-fg-muted";

export function TokenChip({ children, copyValue }: { children: React.ReactNode; copyValue?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = React.useRef<number>();

  React.useEffect(() => () => window.clearTimeout(timerRef.current), []);

  if (!copyValue) return <span className={tokenChipClass}>{children}</span>;

  const copy = () => {
    navigator.clipboard?.writeText(copyValue).catch(() => {});
    setCopied(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <button
      type="button"
      onClick={copy}
      title={`Copy ${copyValue}`}
      aria-label={`Copy ${copyValue}`}
      className={cn(
        tokenChipClass,
        "transition-colors hover:border-[hsl(var(--border-strong))] hover:text-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
      )}
    >
      {copied ? "Copied" : children}
    </button>
  );
}

export function FieldLabel({
  label,
  hint,
  trailing,
  htmlFor,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  trailing?: React.ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="mb-1.5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="block text-[13px] font-medium leading-tight text-fg-strong">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-[12px] font-[450] leading-tight text-fg-warm">{hint}</p>}
      </div>
      {trailing}
    </div>
  );
}

function FieldTrailing({
  token,
  maxLength,
  value,
}: {
  token?: string;
  maxLength?: number;
  value?: unknown;
}) {
  if (!token && maxLength === undefined) return undefined;
  const length = String(value ?? "").length;
  return (
    <span className="flex items-center gap-1.5">
      {maxLength !== undefined && (
        <span
          className={cn(
            "text-[11px] tabular-nums",
            length >= maxLength ? "text-fg-strong" : "text-fg-faint",
          )}
        >
          {length}/{maxLength}
        </span>
      )}
      {token && <TokenChip copyValue={token}>{token}</TokenChip>}
    </span>
  );
}

export function LabeledInput({
  label,
  hint,
  token,
  maxLength,
  className,
  ...props
}: TextInputProps & { label: React.ReactNode; hint?: React.ReactNode; token?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <FieldLabel
        label={label}
        hint={hint}
        trailing={<FieldTrailing token={token} maxLength={maxLength} value={props.value} />}
      />
      <TextInput maxLength={maxLength} {...props} />
    </div>
  );
}

export function LabeledTextarea({
  label,
  hint,
  token,
  maxLength,
  className,
  ...props
}: TextareaProps & { label: React.ReactNode; hint?: React.ReactNode; token?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <FieldLabel
        label={label}
        hint={hint}
        trailing={<FieldTrailing token={token} maxLength={maxLength} value={props.value} />}
      />
      <Textarea maxLength={maxLength} {...props} />
    </div>
  );
}

export function PanelEmpty({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-[12px] border border-dashed border-[hsl(var(--border))] px-5 py-8 text-center">
      <p className="text-[13.5px] font-medium text-fg-strong">{title}</p>
      {description && (
        <p className="mx-auto mt-1 max-w-[42ch] text-[12px] font-[450] leading-relaxed text-fg-warm">
          {description}
        </p>
      )}
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}
