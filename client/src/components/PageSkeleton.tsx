import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

export type PageSkeletonVariant =
  | "dashboard"
  | "list"
  | "table"
  | "feed"
  | "settings"
  | "editor";

/** Pick the loading shape that matches the page being opened. */
export function pageSkeletonVariant(path: string): PageSkeletonVariant {
  const clean = path.split("?")[0].replace(/\/+$/, "") || "/";

  if (
    clean === "/boards/edit" ||
    /^\/boards\/[^/]+\/edit$/.test(clean) ||
    (clean.startsWith("/boards/feedback/") && clean !== "/boards/feedback") ||
    (clean.startsWith("/boards/roadmap/") && clean !== "/boards/roadmap") ||
    (clean.startsWith("/boards/changelog/") && clean !== "/boards/changelog")
  ) {
    return "editor";
  }
  if (clean.startsWith("/workspaces/waitlists/")) return "editor";
  if (clean === "/workspaces/home") return "dashboard";
  if (clean === "/workspaces/members") return "table";
  if (clean.startsWith("/account") || clean.startsWith("/workspaces/configure")) {
    return "settings";
  }
  if (clean === "/boards/feedback") return "list";
  if (clean.startsWith("/boards/roadmap") || clean.startsWith("/boards/changelog")) {
    return "feed";
  }
  return "list";
}

function Block({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={cn("animate-pulse rounded-md bg-[hsl(var(--surface-hover))]", className)}
    />
  );
}

function PageHeading({ wide = false }: { wide?: boolean }) {
  return (
    <div className="space-y-2.5">
      <Block className={wide ? "h-7 w-64" : "h-6 w-44"} />
      <Block className="h-3.5 w-80 max-w-full" />
    </div>
  );
}

function RowLines({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3 rounded-lg border border-border p-3">
          <Block className="h-8 w-8 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Block className={index % 2 === 0 ? "h-3 w-2/5" : "h-3 w-1/3"} />
            <Block className="h-2.5 w-3/5" />
          </div>
          <Block className="h-6 w-14 shrink-0" />
        </div>
      ))}
    </div>
  );
}

function TableSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="grid grid-cols-[1.6fr_0.8fr_0.8fr_0.6fr] gap-4 border-b border-border px-4 py-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <Block key={index} className="h-3 w-20" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="grid grid-cols-[1.6fr_0.8fr_0.8fr_0.6fr] items-center gap-4 border-b border-border px-4 py-3 last:border-none"
        >
          <div className="flex items-center gap-3">
            <Block className="h-8 w-8 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Block className="h-3 w-1/2" />
              <Block className="h-2.5 w-2/3" />
            </div>
          </div>
          <Block className="h-3 w-16" />
          <Block className="h-5 w-14 rounded-full" />
          <Block className="h-3 w-10" />
        </div>
      ))}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeading wide />
      <div className="grid gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="rounded-lg border border-border p-4">
            <Block className="h-3 w-24" />
            <Block className="mt-4 h-8 w-20" />
            <Block className="mt-3 h-2.5 w-28" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="rounded-lg border border-border p-4">
          <Block className="h-4 w-32" />
          <div className="mt-5 flex h-40 items-end gap-2">
            {[42, 66, 51, 78, 60, 88, 72, 94, 68, 82].map((height, index) => (
              <Block key={index} className="flex-1 rounded-t-md" style={{ height: `${height}%` }} />
            ))}
          </div>
        </div>
        <div className="rounded-lg border border-border p-4">
          <Block className="h-4 w-28" />
          <div className="mt-5">
            <RowLines rows={4} />
          </div>
        </div>
      </div>
    </div>
  );
}

function FeedSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeading />
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, column) => (
          <div key={column} className="space-y-3">
            <div className="flex items-center justify-between">
              <Block className="h-3.5 w-24" />
              <Block className="h-5 w-8 rounded-full" />
            </div>
            {Array.from({ length: column === 1 ? 3 : 2 }).map((_, card) => (
              <div key={card} className="space-y-3 rounded-lg border border-border p-4">
                <Block className="h-3.5 w-4/5" />
                <Block className="h-2.5 w-full" />
                <Block className="h-2.5 w-2/3" />
                <div className="flex items-center justify-between pt-1">
                  <Block className="h-6 w-16 rounded-full" />
                  <Block className="h-6 w-6 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeading />
      {Array.from({ length: 3 }).map((_, section) => (
        <div key={section} className="rounded-lg border border-border">
          <div className="border-b border-border px-4 py-3">
            <Block className="h-3.5 w-32" />
          </div>
          {Array.from({ length: section === 0 ? 3 : 2 }).map((_, row) => (
            <div key={row} className="flex items-center justify-between gap-6 border-b border-border px-4 py-3.5 last:border-none">
              <div className="min-w-0 flex-1 space-y-2">
                <Block className="h-3 w-32" />
                <Block className="h-2.5 w-56 max-w-full" />
              </div>
              <Block className="h-8 w-24 rounded-md" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <PageHeading />
        <Block className="h-9 w-24 rounded-md" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="space-y-3 rounded-lg border border-border p-5">
          <Block className="h-8 w-3/5" />
          {Array.from({ length: 7 }).map((_, index) => (
            <Block key={index} className={index === 6 ? "h-3 w-1/2" : "h-3 w-full"} />
          ))}
          <Block className="mt-4 h-32 w-full rounded-md" />
        </div>
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="space-y-2.5 rounded-lg border border-border p-4">
              <Block className="h-3 w-24" />
              <Block className="h-8 w-full rounded-md" />
              <Block className="h-3 w-2/3" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SettingsPanelSkeleton({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading settings" className={cn("space-y-4", className)}>
      <SettingsSkeleton />
    </div>
  );
}

export function PageSkeleton({
  variant = "list",
  className,
}: {
  variant?: PageSkeletonVariant;
  className?: string;
}) {
  const body = (() => {
    switch (variant) {
      case "dashboard":
        return <DashboardSkeleton />;
      case "table":
        return (
          <div className="space-y-6">
            <PageHeading />
            <TableSkeleton />
          </div>
        );
      case "feed":
        return <FeedSkeleton />;
      case "settings":
        return <SettingsSkeleton />;
      case "editor":
        return <EditorSkeleton />;
      default:
        return (
          <div className="space-y-6">
            <PageHeading />
            <RowLines rows={6} />
          </div>
        );
    }
  })();

  return (
    <div
      role="status"
      aria-label="Loading page"
      className={cn("mx-auto w-full max-w-[1060px] px-4 py-6 sm:px-6", className)}
    >
      {body}
    </div>
  );
}

/** Board layout used by the feedback pipeline and roadmap. */
export function KanbanSkeleton({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading board" className={cn("min-h-[360px]", className)}>
      <FeedSkeleton />
    </div>
  );
}

/** Writing surface used by the feedback, roadmap and changelog editors. */
export function ArticleEditorSkeleton({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading editor" className={cn("min-h-[360px]", className)}>
      <EditorSkeleton />
    </div>
  );
}

/** Marketing surface while its secondary page chunk loads. */
export function MarketingPageSkeleton() {
  return (
    <PageSkeleton
      variant="dashboard"
      className="min-h-dvh max-w-[1100px] py-16"
    />
  );
}

/** Waitlist signup page, before its published config arrives. */
export function PublicWaitlistSkeleton() {
  return (
    <div role="status" aria-label="Loading waitlist" className="flex min-h-dvh items-center justify-center px-6">
      <div className="w-full max-w-[420px] space-y-4 rounded-lg border border-border p-6">
        <Block className="h-10 w-10 rounded-full" />
        <Block className="h-7 w-4/5" />
        <Block className="h-3 w-full" />
        <Block className="h-3 w-3/4" />
        <Block className="h-10 w-full rounded-md" />
        <Block className="h-10 w-full rounded-md" />
      </div>
    </div>
  );
}

/** Community board, before its public payload arrives. */
export function PublicCommunitySkeleton() {
  return (
    <div role="status" aria-label="Loading community" className="min-h-dvh">
      <PageSkeleton variant="feed" className="py-10" />
    </div>
  );
}
