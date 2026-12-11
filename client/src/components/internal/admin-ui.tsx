import React from "react";
import type { LucideIcon } from "lucide-react";
import { TextButton } from "@/components/text-button";
import { MetricCard, type MetricTone } from "@/components/ds";
import { cn } from "@/lib/utils";

export function AdminCard({
  title,
  description,
  meta,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const hasHeader = Boolean(title || description || meta);
  return (
    <div
      className={cn(
        "flex h-full flex-col rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] p-3",
        className,
      )}
    >
      {hasHeader && (
        <div className="flex items-start justify-between gap-3">
          <div className="-mt-1 min-w-0">
            {title && <p className="truncate text-[13.5px] font-medium leading-snug text-fg-muted">{title}</p>}
            {description && (
              <div className="mt-0.5 text-[12px] font-[450] leading-snug text-fg-warm/80">{description}</div>
            )}
          </div>
          {meta && <div className="shrink-0">{meta}</div>}
        </div>
      )}
      <div className={cn("min-h-0 flex-1", hasHeader && "mt-3", bodyClassName)}>{children}</div>
    </div>
  );
}

export type AdminTableColumn<T> = {
  key: string;
  header: React.ReactNode;
  render: (row: T) => React.ReactNode;
  align?: "left" | "right";
  className?: string;
  headClassName?: string;
};

export function AdminTable<T>({
  title,
  description,
  icon,
  tone = "brand",
  columns,
  rows,
  rowKey,
  isLoading,
  skeletonRows = 6,
  minWidth = 760,
  empty = "Nothing here yet.",
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  tone?: MetricTone;
  columns: AdminTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  isLoading?: boolean;
  skeletonRows?: number;
  minWidth?: number;
  empty?: React.ReactNode;
}) {
  const headerCell = (column: AdminTableColumn<T>, key: string) => (
    <th
      key={key}
      className={cn(
        "px-2.5 py-2.5 font-semibold",
        column.align === "right" && "text-right",
        column.headClassName,
      )}
    >
      {column.header}
    </th>
  );

  return (
    <MetricCard label={title} hint={description} icon={icon} tone={tone} textPosition="top">
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full border-collapse text-left" style={{ minWidth }}>
          <thead>
            <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">
              {columns.map((column) => headerCell(column, column.key))}
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: skeletonRows }).map((_, i) => (
                <tr key={i} className="border-b border-border last:border-b-0">
                  <td colSpan={columns.length} className="px-2.5 py-3">
                    <div className="h-6 w-full animate-pulse rounded bg-surface-hover" />
                  </td>
                </tr>
              ))
            ) : rows.length > 0 ? (
              rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className="border-b border-border transition-colors last:border-b-0 hover:bg-surface-hover/60"
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={cn(
                        "px-2.5 py-2.5",
                        column.align === "right" && "text-right",
                        column.className,
                      )}
                    >
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="px-2.5 py-10 text-center text-[13px] text-fg-muted">
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </MetricCard>
  );
}

export function AdminPagination({
  page,
  totalPages,
  onPage,
  className,
}: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  className?: string;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className={cn("mt-4 flex items-center justify-between", className)}>
      <p className="text-[12px] text-fg-muted">
        Page {page} of {totalPages}
      </p>
      <div className="flex items-center gap-4">
        <TextButton disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </TextButton>
        <TextButton disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next
        </TextButton>
      </div>
    </div>
  );
}
