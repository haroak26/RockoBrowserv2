import { useEffect, useMemo, useState } from "react";
import { FileDiff, GitBranch, RefreshCw, Save, X } from "lucide-react";
import type { CodeDiffSummary, CodeWorkspace } from "@shared/rocko-code/types";
import { Button, IconButton } from "@/components/button";
import { EmptyState, RockoModal } from "@/components/rocko";
import { cn } from "@/lib/utils";

function diffLineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---")) {
    return "text-[var(--rocko-faint)]";
  }
  if (line.startsWith("@@")) {
    return "bg-[var(--rocko-info-tint)] text-[var(--rocko-info-text)]";
  }
  if (line.startsWith("+")) {
    return "bg-[var(--rocko-success-tint)] text-[var(--rocko-success-text)]";
  }
  if (line.startsWith("-")) {
    return "bg-[var(--rocko-danger-tint)] text-[var(--rocko-danger-text)]";
  }
  return "text-[var(--rocko-mid)]";
}

export function CodeDiffView({ diff }: { diff: string }) {
  const lines = useMemo(() => diff.split("\n"), [diff]);
  return (
    <pre className="min-w-0 whitespace-pre text-[12.5px] leading-[1.65]">
      {lines.map((line, index) => (
        <span
          key={`${index}-${line.slice(0, 12)}`}
          className={cn("block min-w-max px-3", diffLineClass(line))}
        >
          {line || " "}
        </span>
      ))}
    </pre>
  );
}

export function CodeDiffModal({
  open,
  title,
  diff,
  loading,
  onClose,
}: {
  open: boolean;
  title: string;
  diff: string;
  loading: boolean;
  onClose: () => void;
}) {
  return (
    <RockoModal open={open} onClose={onClose} labelledBy="code-diff-title" className="max-w-[780px] p-0">
      <div className="flex items-center gap-2 border-b border-[var(--rocko-hairline)] px-4 py-3">
        <FileDiff className="size-4 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
        <h2 id="code-diff-title" className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-[var(--rocko-ink-soft)]">
          {title}
        </h2>
        <IconButton design="ghost" size="xs" aria-label="Close diff" onClick={onClose}>
          <X className="size-3.5" strokeWidth={2} />
        </IconButton>
      </div>
      <div className="max-h-[70vh] overflow-auto overscroll-contain py-2">
        {loading ? (
          <p className="px-4 py-6 text-[12.5px] text-[var(--rocko-muted)]">Loading diff…</p>
        ) : diff ? (
          <CodeDiffView diff={diff} />
        ) : (
          <p className="px-4 py-6 text-[12.5px] text-[var(--rocko-muted)]">
            This file has no textual diff.
          </p>
        )}
      </div>
    </RockoModal>
  );
}

export function CodeFileModal({
  open,
  title,
  content,
  loading,
  onClose,
  onSave,
  saving = false,
}: {
  open: boolean;
  title: string;
  content: string;
  loading: boolean;
  onClose: () => void;
  onSave?: (content: string) => Promise<void> | void;
  saving?: boolean;
}) {
  const [draft, setDraft] = useState(content);
  const editable = Boolean(onSave);

  useEffect(() => {
    setDraft(content);
  }, [content, open, title]);

  return (
    <RockoModal open={open} onClose={onClose} labelledBy="code-file-title" className="max-w-[780px] p-0">
      <div className="flex items-center gap-2 border-b border-[var(--rocko-hairline)] px-4 py-3">
        <h2 id="code-file-title" className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-[var(--rocko-ink-soft)]">
          {title}
        </h2>
        {editable && !loading ? (
          <Button
            type="button"
            size="xs"
            design="outline"
            isLoading={saving}
            disabled={saving || draft === content}
            onClick={() => void onSave?.(draft)}
          >
            <Save className="size-3" strokeWidth={2} />
            Save
          </Button>
        ) : null}
        <IconButton design="ghost" size="xs" aria-label="Close file" onClick={onClose}>
          <X className="size-3.5" strokeWidth={2} />
        </IconButton>
      </div>
      <div className="max-h-[70vh] overflow-auto overscroll-contain py-2">
        {loading ? (
          <p className="px-4 py-6 text-[12.5px] text-[var(--rocko-muted)]">Loading file…</p>
        ) : editable ? (
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            spellCheck={false}
            aria-label={`Edit ${title}`}
            className="block min-h-[46vh] w-full resize-none bg-transparent px-3 font-mono text-[12.5px] leading-[1.65] text-[var(--rocko-mid)] outline-none"
          />
        ) : (
          <pre className="min-w-0 whitespace-pre px-3 text-[12.5px] leading-[1.65] text-[var(--rocko-mid)]">
            {content || "This file is empty."}
          </pre>
        )}
      </div>
    </RockoModal>
  );
}

function baseName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

function parentPath(path: string): string {
  const parts = path.split("/");
  parts.pop();
  return parts.join("/");
}

function CodeChangeList({
  diff,
  loading,
  onOpenFile,
}: {
  diff: CodeDiffSummary[];
  loading: boolean;
  onOpenFile: (path: string) => void;
}) {
  const totals = useMemo(
    () =>
      diff.reduce(
        (sum, row) => ({
          additions: sum.additions + row.additions,
          deletions: sum.deletions + row.deletions,
        }),
        { additions: 0, deletions: 0 },
      ),
    [diff],
  );

  if (diff.length === 0) {
    return (
      <EmptyState
        compact
        icon={FileDiff}
        title={loading ? "Looking for changes…" : "Rocko Code has not changed any files yet."}
        className="mt-1"
      />
    );
  }

  return (
    <>
      <div className="mb-2 flex items-center gap-2 px-1 text-[10.5px] tabular-nums">
        <span className="text-[var(--rocko-success-text)]">+{totals.additions}</span>
        <span className="text-[var(--rocko-danger-text)]">−{totals.deletions}</span>
        <span className="text-[var(--rocko-faint)]">
          in {diff.length} {diff.length === 1 ? "file" : "files"}
        </span>
      </div>
      <ul className="space-y-0.5">
        {diff.map((row) => (
          <li key={row.file}>
            <button
              type="button"
              onClick={() => onOpenFile(row.file)}
              className="group flex w-full min-w-0 items-center gap-2 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-[11.5px] leading-[1.35] text-[var(--rocko-ink-soft)]">
                  {baseName(row.file)}
                </span>
                {parentPath(row.file) && (
                  <span className="mt-0.5 block truncate font-mono text-[10px] leading-[1.35] text-[var(--rocko-faint)]">
                    {parentPath(row.file)}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[10.5px] tabular-nums">
                <span className="text-[var(--rocko-success-text)]">+{row.additions}</span>{" "}
                <span className="text-[var(--rocko-danger-text)]">−{row.deletions}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function CodeChangesPanel({
  diff,
  loading,
  onOpenFile,
}: {
  diff: CodeDiffSummary[];
  loading: boolean;
  onOpenFile: (path: string) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-3 pt-2">
        <CodeChangeList diff={diff} loading={loading} onOpenFile={onOpenFile} />
      </div>
    </div>
  );
}

export function CodeGitPanel({
  workspace,
  diff,
  loading,
  onOpenFile,
  onCreatePr,
  onRefresh,
  shipping,
}: {
  workspace: CodeWorkspace;
  diff: CodeDiffSummary[];
  loading: boolean;
  onOpenFile: (path: string) => void;
  onCreatePr: () => void;
  onRefresh: () => void;
  shipping: boolean;
}) {
  const connected = Boolean(workspace.installationId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-[var(--rocko-hairline)] px-3 py-3">
        <div className="flex items-start gap-2">
          <span
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-[10px]",
              connected
                ? "bg-[var(--rocko-success-tint)] text-[var(--rocko-success-text)]"
                : "bg-[var(--rocko-fill)] text-[var(--rocko-mid)]",
            )}
          >
            <GitBranch className="size-4" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--rocko-fg)]">
              {connected ? "Git connected" : "Git not connected"}
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  connected ? "bg-[var(--rocko-success)]" : "bg-[var(--rocko-ghost)]",
                )}
              />
            </p>
            <p className="truncate text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
              {workspace.repoFullName}
            </p>
          </div>
          <IconButton
            design="ghost"
            size="xs"
            aria-label="Refresh git status"
            title="Refresh"
            onClick={onRefresh}
          >
            <RefreshCw className={cn("size-3", loading && "animate-spin")} strokeWidth={2} />
          </IconButton>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] leading-none text-[var(--rocko-muted)]">
          <span className="rounded-[5px] border border-[var(--rocko-line)] bg-[var(--rocko-hover-fill)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rocko-mid)]">
            {workspace.branch}
          </span>
          <span>from {workspace.defaultBranch}</span>
          <span aria-hidden>·</span>
          <span>
            {diff.length} {diff.length === 1 ? "file" : "files"} changed
          </span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-3 pt-2">
        <CodeChangeList diff={diff} loading={loading} onOpenFile={onOpenFile} />
      </div>
      <div className="shrink-0 border-t border-[var(--rocko-hairline)] p-2.5">
        <Button
          type="button"
          design="secondary"
          size="sm"
          className="w-full"
          disabled={diff.length === 0 || shipping}
          isLoading={shipping}
          onClick={onCreatePr}
        >
          Create pull request
        </Button>
      </div>
    </div>
  );
}
