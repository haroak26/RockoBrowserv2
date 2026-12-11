import type { ReactNode } from "react";
import { ArrowUpRight, GitBranch, Trash2 } from "lucide-react";
import type { CodeWorkspace } from "@shared/rocko-code/types";
import { Card, TagChip } from "@/components/rocko";
import { cn } from "@/lib/utils";
import { appHostname, type ConnectedApp } from "./apps-data";

function formatWhen(value: number | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = Date.now();
  const diff = now - date.getTime();
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Flush preview thumbnail: a live iframe when running, else the project name. */
function PreviewFrame({ url, label }: { url?: string | null; label: string }) {
  return (
    <div className="relative h-[148px] overflow-hidden border-b border-[var(--rocko-hairline)] bg-[var(--rocko-surface)]">
      {url ? (
        <iframe
          src={url}
          title={`${label} preview`}
          loading="lazy"
          tabIndex={-1}
          aria-hidden
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
          className="pointer-events-none absolute inset-0 h-full w-full border-0 bg-[var(--rocko-surface)]"
        />
      ) : (
        <div className="grid h-full place-items-center px-6 text-center">
          <span className="max-w-full truncate text-[13px] font-medium text-[var(--rocko-mid)]">
            {label}
          </span>
        </div>
      )}
    </div>
  );
}

function CardShell({
  title,
  meta,
  description,
  footer,
  preview,
  confirming,
  onOpen,
  onDelete,
}: {
  title: string;
  meta: ReactNode;
  description?: string | null;
  footer: string;
  preview?: ReactNode;
  confirming?: boolean;
  onOpen: () => void;
  onDelete?: () => void;
}) {
  return (
    <Card>
      {preview}
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col items-start p-3.5 text-left"
      >
        <span className="block min-w-0 max-w-full truncate text-[13.5px] font-medium leading-[1.35] text-[var(--rocko-ink-soft)]">
          {title}
        </span>
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">{meta}</span>
        {description ? (
          <span className="mt-2 line-clamp-2 block text-[11.5px] leading-[1.5] text-[var(--rocko-faint)]">
            {description}
          </span>
        ) : null}
      </button>
      <div className="flex items-stretch border-t border-[var(--rocko-hairline)]">
        <button
          type="button"
          onClick={onOpen}
          className="flex flex-1 items-center justify-between px-3.5 py-2 text-left text-[11.5px] text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-hover-fill)]"
        >
          <span className="truncate">{footer}</span>
          <ArrowUpRight className="size-3.5 text-[var(--rocko-ghost)]" strokeWidth={1.8} />
        </button>
        {onDelete ? (
          <button
            type="button"
            onClick={onDelete}
            aria-label={confirming ? `Confirm delete ${title}` : `Delete ${title}`}
            className={cn(
              "grid w-9 shrink-0 place-items-center border-l border-[var(--rocko-hairline)] transition-colors",
              confirming
                ? "bg-[var(--rocko-danger-tint)] text-[var(--rocko-danger-text)]"
                : "text-[var(--rocko-ghost)] hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-danger-text)]",
            )}
          >
            <Trash2 className="size-3.5" strokeWidth={1.8} />
          </button>
        ) : null}
      </div>
    </Card>
  );
}

export function RepositoryCard({
  workspace,
  onOpen,
  onDelete,
  showPreview = false,
  confirming = false,
}: {
  workspace: CodeWorkspace;
  onOpen: () => void;
  onDelete?: () => void;
  showPreview?: boolean;
  confirming?: boolean;
}) {
  const livePreview =
    workspace.runStatus === "running" ? workspace.previewUrl : null;
  return (
    <CardShell
      title={workspace.repoFullName}
      preview={
        showPreview ? (
          <PreviewFrame url={livePreview} label={workspace.repoName} />
        ) : undefined
      }
      meta={
        <>
          <TagChip>
            <span className="flex items-center gap-1">
              <GitBranch className="size-2.5" strokeWidth={2} />
              {workspace.branch}
            </span>
          </TagChip>
          <span className="text-[10.5px] tabular-nums leading-[1.5] text-[var(--rocko-faint)]">
            {formatWhen(workspace.updatedAt)}
          </span>
        </>
      }
      description={workspace.lastError || workspace.statusDetail}
      footer={
        workspace.status === "error"
          ? "Open to retry"
          : workspace.status === "ready"
            ? "Continue Work"
            : "Open workspace"
      }
      confirming={confirming}
      onOpen={onOpen}
      onDelete={onDelete}
    />
  );
}

export function ConnectedAppCard({
  app,
  onOpen,
  onDelete,
  showPreview = false,
  confirming = false,
}: {
  app: ConnectedApp;
  onOpen: () => void;
  onDelete?: () => void;
  showPreview?: boolean;
  confirming?: boolean;
}) {
  const host = appHostname(app.url);
  return (
    <CardShell
      title={app.name}
      preview={
        showPreview ? <PreviewFrame url={null} label={app.name} /> : undefined
      }
      meta={
        <>
          <TagChip>{host}</TagChip>
          <span className="text-[10.5px] tabular-nums leading-[1.5] text-[var(--rocko-faint)]">
            {formatWhen(app.updatedAt)}
          </span>
        </>
      }
      description={app.description}
      footer="Continue Work"
      confirming={confirming}
      onOpen={onOpen}
      onDelete={onDelete}
    />
  );
}
