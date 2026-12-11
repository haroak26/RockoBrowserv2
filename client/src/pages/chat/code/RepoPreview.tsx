import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Square,
} from "lucide-react";
import type { CodeWorkspace } from "@shared/rocko-code/types";
import { Button, IconButton } from "@/components/button";

function normalizePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "/") return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function RepoPreview({
  workspace,
  nonce,
  onRefresh,
  onStop,
  stopping,
}: {
  workspace: CodeWorkspace;
  nonce: number;
  onRefresh: () => void;
  onStop: () => void;
  stopping: boolean;
}) {
  const running = workspace.runStatus === "running";
  const starting = workspace.runStatus === "starting";
  const url = workspace.previewUrl;

  const [path, setPath] = useState("/");
  const [pathInput, setPathInput] = useState("/");
  const [history, setHistory] = useState<string[]>(["/"]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [frameFailed, setFrameFailed] = useState(false);

  useEffect(() => {
    setPath("/");
    setPathInput("/");
    setHistory(["/"]);
    setHistoryIndex(0);
  }, [url]);

  useEffect(() => {
    setFrameFailed(false);
  }, [nonce, path]);

  const src = useMemo(() => {
    if (!url) return null;
    try {
      const base = new URL(url);
      const relative = path.replace(/^\/+/, "");
      const target = new URL(relative, base);
      if (!relative.includes("?")) target.search = base.search;
      target.hash = "";
      return target.toString();
    } catch {
      return url;
    }
  }, [path, url]);

  const navigateTo = (raw: string) => {
    const next = normalizePath(raw);
    const trimmed = history.slice(0, historyIndex + 1);
    const same = trimmed[trimmed.length - 1] === next;
    const nextHistory = same ? trimmed : [...trimmed, next];
    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length - 1);
    setPath(next);
    setPathInput(next);
  };

  const goBack = () => {
    if (historyIndex <= 0) return;
    const nextIndex = historyIndex - 1;
    const next = history[nextIndex];
    setHistoryIndex(nextIndex);
    setPath(next);
    setPathInput(next);
  };

  const goForward = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIndex = historyIndex + 1;
    const next = history[nextIndex];
    setHistoryIndex(nextIndex);
    setPath(next);
    setPathInput(next);
  };

  const addressDisabled = !running || !url;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--rocko-surface)]">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--rocko-hairline)] bg-[var(--rocko-surface)] px-2">
        <div className="flex items-center">
          <IconButton
            design="ghost"
            size="sm"
            className="text-[var(--rocko-mid-soft)] hover:text-[var(--rocko-fg)]"
            aria-label="Back"
            title="Back"
            disabled={historyIndex <= 0}
            onClick={goBack}
          >
            <ArrowLeft strokeWidth={2} />
          </IconButton>
          <IconButton
            design="ghost"
            size="sm"
            className="text-[var(--rocko-mid-soft)] hover:text-[var(--rocko-fg)]"
            aria-label="Forward"
            title="Forward"
            disabled={historyIndex >= history.length - 1}
            onClick={goForward}
          >
            <ArrowRight strokeWidth={2} />
          </IconButton>
        </div>
        <form
          className="mx-auto flex h-8 w-full max-w-[320px] min-w-0 items-center gap-1.5 rounded-full border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-3 transition-colors focus-within:border-[var(--rocko-line-strong)]"
          onSubmit={(event) => {
            event.preventDefault();
            navigateTo(pathInput);
          }}
        >
          <ShieldCheck
            aria-hidden
            className="size-3.5 shrink-0 text-[var(--rocko-muted)]"
            strokeWidth={1.9}
          />
          <span className="shrink-0 select-none text-[12px] font-medium leading-none text-[var(--rocko-ink-soft)]">
            rocko.live
          </span>
          <span className="shrink-0 text-[12px] leading-none text-[var(--rocko-faint)]">
            /
          </span>
          <input
            value={pathInput.replace(/^\/+/, "")}
            onChange={(event) =>
              setPathInput(`/${event.target.value.replace(/^\/+/, "")}`)
            }
            onKeyDown={(event) => {
              if (event.key === "Escape") setPathInput(path);
            }}
            onBlur={() => navigateTo(pathInput)}
            disabled={addressDisabled}
            aria-label="Preview page path"
            title="rocko.live page path"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            placeholder=""
            className="min-w-0 flex-1 bg-transparent text-[12px] leading-none text-[var(--rocko-fg)] outline-none placeholder:text-[var(--rocko-faint)] disabled:cursor-not-allowed"
          />
        </form>
        <div className="flex items-center">
          <IconButton
            design="ghost"
            size="sm"
            className="text-[var(--rocko-mid-soft)] hover:text-[var(--rocko-fg)]"
            aria-label="Refresh preview"
            title="Refresh preview"
            disabled={!running}
            onClick={onRefresh}
          >
            <RefreshCw strokeWidth={2} />
          </IconButton>
          {src ? (
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              aria-label="View in browser"
              title="View in browser"
              className="grid size-8 shrink-0 place-items-center rounded-[8px] text-[var(--rocko-mid-soft)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]"
            >
              <ExternalLink className="size-3.5" strokeWidth={2} />
            </a>
          ) : (
            <span className="grid size-8 shrink-0 place-items-center text-[var(--rocko-mid-soft)] opacity-50">
              <ExternalLink className="size-3.5" strokeWidth={2} />
            </span>
          )}
          {running ? (
            <IconButton
              design="ghost"
              size="sm"
              className="text-[var(--rocko-mid-soft)] hover:text-[var(--rocko-fg)]"
              aria-label="Stop the app"
              title="Stop"
              disabled={stopping}
              onClick={onStop}
            >
              <Square strokeWidth={2} />
            </IconButton>
          ) : null}
        </div>
      </div>

      {running && src ? (
        <div className="relative min-h-0 flex-1 overflow-hidden bg-[var(--rocko-surface)]">
          <iframe
            key={`${src}-${nonce}`}
            src={src}
            title={`${workspace.repoFullName} preview`}
            className="absolute inset-0 h-full w-full border-0 bg-[var(--rocko-surface)]"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
            onError={() => setFrameFailed(true)}
          />
          {frameFailed ? (
            <div className="absolute inset-0 grid place-items-center bg-[var(--rocko-surface)] px-6 text-center">
              <div className="max-w-[360px]">
                <p className="text-[13px] font-medium text-[var(--rocko-fg)]">
                  Preview can't connect
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--rocko-mid)]">
                  The app may still be starting, or the preview domain isn't
                  reachable from this network.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-3"
                  onClick={() => window.open(src, "_blank", "noopener")}
                >
                  Open preview
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 place-items-center bg-[var(--rocko-surface)] px-6 py-16 text-center">
          <div className="max-w-[380px]">
            <p className="text-[14px] font-medium text-[var(--rocko-fg)]">
              {starting
                ? "Installing and starting the app"
                : workspace.runStatus === "error"
                  ? "The app could not start"
                  : "Run the repository to see it live"}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--rocko-mid)]">
              {workspace.lastError ||
                (starting
                  ? "Installing dependencies and starting the dev server. This can take a minute."
                  : workspace.statusDetail ??
                    "Use Run to start the dev server and open a live preview.")}
            </p>
            {!starting && workspace.runStatus !== "error" ? (
              <Button type="button" size="sm" className="mt-4" onClick={onRefresh}>
                {workspace.runStatus === "stopped" ? "Start app" : "Refresh"}
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
