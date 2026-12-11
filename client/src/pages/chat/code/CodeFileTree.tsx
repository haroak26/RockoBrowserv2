import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CloudOff,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { MICRO_LABEL } from "@/components/rocko";
import { cn } from "@/lib/utils";
import { loadCodeFiles } from "./code-api";

export interface CodeTreeEntry {
  name: string;
  path: string;
  type: "file" | "directory";
  ignored: boolean;
  size?: number;
}

export function sortCodeEntries(entries: CodeTreeEntry[]): CodeTreeEntry[] {
  return [...entries].sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
}

function FileIcon({ name }: { name: string }) {
  if (/\.(?:json)$/i.test(name)) {
    return <FileJson className="size-[13px]" strokeWidth={1.7} />;
  }
  if (/\.(?:md|mdx|txt|ya?ml|toml|lock)$/i.test(name)) {
    return <FileText className="size-[13px]" strokeWidth={1.7} />;
  }
  return <FileCode2 className="size-[13px]" strokeWidth={1.7} />;
}

function matchesFilter(entry: CodeTreeEntry, needle: string): boolean {
  if (!needle) return true;
  return entry.name.toLowerCase().includes(needle) || entry.path.toLowerCase().includes(needle);
}

/**
 * The workspace file tree. It loads directories lazily, keeps the expansion
 * state locally, and can filter the visible entries by name.
 */
export function CodeFileTree({
  workspaceId,
  refreshKey,
  selectedPath,
  changed,
  onSelect,
  onRefresh,
  className,
}: {
  workspaceId: string;
  refreshKey: number;
  selectedPath: string | null;
  changed: Set<string>;
  onSelect: (path: string) => void;
  onRefresh?: () => void;
  className?: string;
}) {
  const [root, setRoot] = useState<CodeTreeEntry[]>([]);
  const [children, setChildren] = useState<Record<string, CodeTreeEntry[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [filter, setFilter] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const lastRefreshRef = useRef(refreshKey);
  const needle = filter.trim().toLowerCase();

  const readRoot = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await loadCodeFiles(workspaceId);
      setRoot(sortCodeEntries(payload.files));
      setError(null);
      setOffline(Boolean(payload.sandboxOffline));
      setNotice(payload.message ?? null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load files.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void readRoot();
  }, [readRoot]);

  useEffect(() => {
    if (lastRefreshRef.current === refreshKey) return;
    lastRefreshRef.current = refreshKey;
    void readRoot();
  }, [readRoot, refreshKey]);

  const loadDirectory = useCallback(
    async (target: string) => {
      setLoadingDirs((current) => new Set(current).add(target));
      try {
        const payload = await loadCodeFiles(workspaceId, target);
        setChildren((current) => ({
          ...current,
          [target]: sortCodeEntries(payload.files),
        }));
        if (payload.sandboxOffline) {
          setOffline(true);
          setNotice(payload.message ?? null);
        }
      } catch (loadError) {
        setError(
          loadError instanceof Error ? loadError.message : "Could not open this folder.",
        );
      } finally {
        setLoadingDirs((current) => {
          const next = new Set(current);
          next.delete(target);
          return next;
        });
      }
    },
    [workspaceId],
  );

  // Folders only expand — the tree cannot be collapsed, so the chevrons are gone.
  const openDir = async (entry: CodeTreeEntry) => {
    if (!open.has(entry.path)) {
      const next = new Set(open);
      next.add(entry.path);
      setOpen(next);
    }
    if (!children[entry.path]) await loadDirectory(entry.path);
  };

  const changedFolders = useMemo(() => {
    const folders = new Set<string>();
    for (const file of changed) {
      const parts = file.split("/");
      for (let index = 1; index < parts.length; index += 1) {
        folders.add(parts.slice(0, index).join("/"));
      }
    }
    return folders;
  }, [changed]);

  const visible = useMemo(
    () => (needle ? root.filter((entry) => matchesFilter(entry, needle)) : root),
    [needle, root],
  );

  const renderEntries = (entries: CodeTreeEntry[], depth: number): React.ReactNode =>
    entries
      .filter((entry) => matchesFilter(entry, needle))
      .map((entry) => {
        const isOpen = open.has(entry.path);
        const active = selectedPath === entry.path;
        const isChanged =
          entry.type === "file"
            ? changed.has(entry.path)
            : changedFolders.has(entry.path);
        return (
          <div key={entry.path}>
            <button
              type="button"
              onClick={() => {
                if (entry.type === "file") {
                  onSelect(entry.path);
                  return;
                }
                void openDir(entry);
              }}
              aria-current={active ? "true" : undefined}
              title={entry.path}
              className={cn(
                "group flex h-[26px] w-full min-w-0 items-center gap-1 rounded-[7px] pr-2 text-left transition-colors",
                active
                  ? "bg-[var(--rocko-fill)] text-[var(--rocko-fg)]"
                  : "text-[var(--rocko-mid)] hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]",
                entry.ignored && !active && "opacity-55",
              )}
              style={{ paddingLeft: `${6 + depth * 14}px` }}
            >
              <span
                className={cn(
                  "grid size-4 shrink-0 place-items-center",
                  active ? "text-[var(--rocko-mid)]" : "text-[var(--rocko-faint)]",
                )}
              >
                {entry.type === "directory" ? (
                  loadingDirs.has(entry.path) ? (
                    <LoaderCircle className="size-3 animate-spin" strokeWidth={2} />
                  ) : isOpen ? (
                    <FolderOpen className="size-[13px]" strokeWidth={1.7} />
                  ) : (
                    <Folder className="size-[13px]" strokeWidth={1.7} />
                  )
                ) : (
                  <FileIcon name={entry.name} />
                )}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate py-0.5 text-[12px] leading-[1.6]",
                  active && "font-medium",
                )}
              >
                {entry.name}
              </span>
              {isChanged ? (
                <span
                  aria-label="Changed"
                  className="size-1.5 shrink-0 rounded-full bg-[var(--rocko-success)]"
                />
              ) : null}
            </button>
            {entry.type === "directory" && isOpen && children[entry.path] ? (
              <div>{renderEntries(children[entry.path], depth + 1)}</div>
            ) : null}
          </div>
        );
      });

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col bg-[var(--rocko-editor-bg)]", className)}>
      <div className="flex h-9 shrink-0 items-center gap-1.5 px-2.5">
        {filterOpen ? (
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-[var(--rocko-faint)]"
              strokeWidth={2}
            />
            <TextInput
              autoFocus
              size="xs"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setFilter("");
                  setFilterOpen(false);
                }
              }}
              placeholder="Filter files"
              aria-label="Filter files"
              className="h-7 pl-7 pr-7 text-[11.5px]"
            />
            <button
              type="button"
              aria-label="Close filter"
              onClick={() => {
                setFilter("");
                setFilterOpen(false);
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--rocko-ghost)] transition-colors hover:text-[var(--rocko-fg)]"
            >
              <X className="size-3" strokeWidth={2} />
            </button>
          </div>
        ) : (
          <>
            <span className="text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
              Files
            </span>
            <span className="ml-auto flex items-center gap-0.5">
              <IconButton
                design="ghost"
                size="xs"
                aria-label="Filter files"
                title="Filter files"
                onClick={() => setFilterOpen(true)}
              >
                <Search className="size-3" strokeWidth={2} />
              </IconButton>
              <IconButton
                design="ghost"
                size="xs"
                aria-label="Refresh files"
                title="Refresh files"
                onClick={() => {
                  void readRoot();
                  onRefresh?.();
                }}
              >
                <RefreshCw className="size-3" strokeWidth={2} />
              </IconButton>
            </span>
          </>
        )}
      </div>
      {error ? (
        <p className="mx-2 mb-1 shrink-0 rounded-[8px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--rocko-danger-text)]">
          {error}
        </p>
      ) : null}
      {offline ? (
        <p className="mx-2 mb-1 flex shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--rocko-warning-text)]">
          <CloudOff className="size-3 shrink-0" strokeWidth={2} />
          <span className="min-w-0 truncate">
            {notice ?? "The sandbox is offline."}
          </span>
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-3">
        {loading ? (
          <div className="space-y-1.5 px-2 py-2">
            {[0, 1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-3 animate-pulse rounded-full bg-[var(--rocko-fill)]"
                style={{ width: `${70 - row * 8}%` }}
              />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <p className="px-2 py-3 text-[11.5px] leading-[1.5] text-[var(--rocko-muted)]">
            {needle ? `Nothing matches “${filter.trim()}”.` : "No files yet."}
          </p>
        ) : (
          renderEntries(visible, 0)
        )}
      </div>
      {needle ? (
        <div className="shrink-0 border-t border-[var(--rocko-hairline)] px-2.5 py-1.5">
          <span className={MICRO_LABEL}>
            {visible.length} {visible.length === 1 ? "match" : "matches"}
          </span>
        </div>
      ) : null}
    </div>
  );
}
