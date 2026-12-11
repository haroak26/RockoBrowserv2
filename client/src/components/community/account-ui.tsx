import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

/** Hairline settings card shared by the community account surfaces. */
export function AccountCard({
  children,
  className,
  theme = "app",
}: {
  children: ReactNode;
  className?: string;
  /** Community boards use their themed `--c-*` tokens instead of the app tokens. */
  theme?: "app" | "community";
}) {
  const community = theme === "community";

  return (
    <div
      className={cn(
        "overflow-hidden rounded-[12px] border",
        community
          ? "border-[var(--c-card-edge)] bg-[var(--c-panel)] shadow-[var(--c-shadow-card)]"
          : "border-[hsl(var(--border))] bg-[hsl(var(--card-fill))]",
        className,
      )}
    >
      <div
        className={cn(
          "divide-y px-4",
          community ? "divide-[var(--c-hairline)]" : "divide-[hsl(var(--border))]",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** Label/value row with an optional trailing control. */
export function AccountRow({
  label,
  description,
  children,
  theme = "app",
}: {
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  theme?: "app" | "community";
}) {
  return (
    <div className="flex min-h-11 flex-row items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p
          className={cn(
            "font-medium leading-tight",
            theme === "community" ? "text-[13.5px] text-[var(--c-fg)]" : "text-[13px] text-foreground",
          )}
        >
          {label}
        </p>
        {description && (
          <p
            className={cn(
              "mt-0.5",
              theme === "community"
                ? "text-[12px] leading-tight text-[var(--c-muted)]"
                : "text-[11.5px] leading-snug text-fg-muted",
            )}
          >
            {description}
          </p>
        )}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

/** Referral link field. One responsive layout everywhere: the URL truncates
    instead of pushing the copy control off-screen, so it behaves the same on
    phones and desktop. */
export function ReferralField({
  url,
  className,
  theme = "app",
}: {
  url: string;
  className?: string;
  /** Community boards use their themed `--c-*` tokens instead of the app tokens. */
  theme?: "app" | "community";
}) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const community = theme === "community";

  return (
    <div
      className={cn(
        "flex h-10 w-full min-w-0 items-center gap-2 rounded-[10px] border pl-3 pr-1",
        community
          ? "border-[var(--c-border)] bg-[var(--c-surface)]"
          : "border-[hsl(var(--border))] bg-[hsl(var(--surface-hover)/0.45)]",
        className,
      )}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-mono text-[11.5px] leading-none sm:text-[12px]",
          community ? "text-[var(--c-muted)]" : "text-fg-muted",
        )}
      >
        {url}
      </span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy referral link"}
        className={cn(
          "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium leading-none transition-colors",
          community
            ? "text-[var(--c-accent)] hover:bg-[var(--c-panel)]"
            : "text-[hsl(var(--brand))] hover:bg-[hsl(var(--surface-hover))]",
        )}
      >
        {copied ? (
          <Check size={13} strokeWidth={2.6} aria-hidden />
        ) : (
          <Copy size={13} strokeWidth={2} aria-hidden />
        )}
        <span>{copied ? "Copied" : "Copy link"}</span>
      </button>
    </div>
  );
}
