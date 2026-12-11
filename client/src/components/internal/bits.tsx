import React from "react";
import { Badge } from "@/components/ds";
import type { AccountStatus } from "@/hooks/use-internal";

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

const STATUS_TONES: Record<AccountStatus, "success" | "warning" | "danger"> = {
  active: "success",
  paused: "warning",
  banned: "danger",
};

export function StatusPill({ status }: { status: AccountStatus }) {
  return (
    <Badge tone={STATUS_TONES[status] ?? "neutral"} size="md" className="capitalize">
      {status}
    </Badge>
  );
}

export function LabeledField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-[13px] font-medium text-foreground">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-fg-muted">{hint}</span> : null}
    </label>
  );
}
