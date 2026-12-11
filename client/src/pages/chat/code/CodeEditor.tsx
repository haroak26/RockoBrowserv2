import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { sql } from "@codemirror/lang-sql";
import { markdown } from "@codemirror/lang-markdown";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { Check, CloudOff, Copy, Download, FileCode2 } from "lucide-react";
import { EmptyState } from "@/components/rocko";
import { cn } from "@/lib/utils";
import { loadCodeFile, saveCodeFile } from "./code-api";

function extensionFor(path: string) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "ts" || ext === "tsx") return [javascript({ jsx: ext === "tsx", typescript: true })];
  if (ext === "js" || ext === "jsx") return [javascript({ jsx: ext === "jsx" })];
  if (ext === "json") return [json()];
  if (ext === "sql") return [sql()];
  if (ext === "md" || ext === "mdx") return [markdown()];
  if (ext === "css") return [css()];
  if (ext === "html" || ext === "htm") return [html()];
  return [];
}

const rockoSyntax = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--rocko-info-text)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--rocko-success-text)" },
  { tag: [t.number, t.bool, t.null], color: "var(--rocko-warning-text)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--rocko-faint)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--rocko-fg)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--rocko-info-text)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--rocko-mid)" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "var(--rocko-ink-soft)" },
  { tag: [t.tagName, t.angleBracket], color: "var(--rocko-info-text)" },
  { tag: [t.meta, t.processingInstruction], color: "var(--rocko-faint)" },
  { tag: t.link, color: "var(--rocko-info-text)", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.heading, color: "var(--rocko-fg)", fontWeight: "600" },
  { tag: t.invalid, color: "var(--rocko-danger-text)" },
]);

const ROCKO_SYNTAX = syntaxHighlighting(rockoSyntax);

const LANGUAGE_LABELS: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  jsx: "JSX",
  json: "JSON",
  sql: "SQL",
  md: "Markdown",
  mdx: "MDX",
  css: "CSS",
  html: "HTML",
  yml: "YAML",
  yaml: "YAML",
};

export function languageLabel(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return LANGUAGE_LABELS[ext] ?? (ext ? ext.toUpperCase() : "Text");
}

/**
 * The file editor. Edits are saved back to the sandbox on a short debounce and
 * the durable mirror is updated by the server.
 */
export function CodeEditor({
  workspaceId,
  path,
  editable,
  refreshKey,
  onDirtyChange,
  className,
}: {
  workspaceId: string;
  path: string | null;
  editable: boolean;
  refreshKey: number;
  onDirtyChange?: (dirty: boolean) => void;
  className?: string;
}) {
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [copied, setCopied] = useState(false);
  const stateRef = useRef({ path, content, savedContent, editable });
  const lastRefreshRef = useRef(refreshKey);

  useEffect(() => {
    stateRef.current = { path, content, savedContent, editable };
    onDirtyChange?.(path !== null && content !== savedContent);
  }, [content, editable, onDirtyChange, path, savedContent]);

  const persist = useCallback(
    async (target: string, value: string) => {
      setSaving(true);
      try {
        const result = await saveCodeFile(workspaceId, target, value);
        if (stateRef.current.path === target) setSavedContent(value);
        setError(null);
        if (result.applied === false) {
          setOffline(true);
        } else {
          setOffline(false);
        }
      } catch (saveError) {
        setError(
          saveError instanceof Error ? saveError.message : "Could not save the file.",
        );
      } finally {
        setSaving(false);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (!path) {
      setContent("");
      setSavedContent("");
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const payload = await loadCodeFile(workspaceId, path);
        if (cancelled) return;
        setContent(payload.content ?? "");
        setSavedContent(payload.content ?? "");
        setError(null);
        setOffline(Boolean(payload.sandboxOffline));
      } catch (loadError) {
        if (cancelled) return;
        setContent("");
        setSavedContent("");
        setError(
          loadError instanceof Error ? loadError.message : "Could not read the file.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [path, workspaceId]);

  useEffect(() => {
    if (lastRefreshRef.current === refreshKey) return;
    lastRefreshRef.current = refreshKey;
    const current = stateRef.current;
    if (!current.path || current.content !== current.savedContent) return;
    void (async () => {
      try {
        const payload = await loadCodeFile(workspaceId, current.path!);
        if (stateRef.current.path !== current.path) return;
        setContent(payload.content ?? "");
        setSavedContent(payload.content ?? "");
      } catch {
        // Leave the editor as-is if the refresh fails.
      }
    })();
  }, [refreshKey, workspaceId]);

  useEffect(() => {
    if (!editable || !path || content === savedContent) return;
    const timer = window.setTimeout(() => {
      void persist(path, content);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [content, editable, path, persist, savedContent]);

  useEffect(() => {
    return () => {
      const current = stateRef.current;
      if (
        current.editable &&
        current.path &&
        current.content !== current.savedContent
      ) {
        void saveCodeFile(workspaceId, current.path, current.content).catch(
          () => undefined,
        );
      }
    };
  }, [workspaceId]);

  const extensions = useMemo(
    () => [...(path ? extensionFor(path) : []), ROCKO_SYNTAX],
    [path],
  );
  const dirty = path !== null && content !== savedContent;
  const segments = path ? path.split("/") : [];

  const copyContent = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Clipboard access is unavailable.
    }
  }, [content]);

  const downloadFile = useCallback(() => {
    if (!path) return;
    const name = path.split("/").pop() || "file";
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/plain;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [content, path]);

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--rocko-surface)]", className)}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-[var(--rocko-hairline)] px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 font-sans text-[13px] leading-[1.5]">
          {path ? (
            segments.map((segment, index) => (
              <span key={`${index}-${segment}`} className="flex min-w-0 items-center gap-2">
                {index > 0 && (
                  <span aria-hidden className="shrink-0 text-[var(--rocko-ghost)]">
                    /
                  </span>
                )}
                <span
                  className={cn(
                    "truncate py-0.5",
                    index === segments.length - 1
                      ? "font-medium text-[var(--rocko-fg)]"
                      : "text-[var(--rocko-mid)]",
                  )}
                >
                  {segment}
                </span>
              </span>
            ))
          ) : (
            <span className="leading-[1.5] text-[var(--rocko-muted)]">Select a file</span>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-[10px] leading-[1.4] text-[var(--rocko-faint)]">
          {dirty || saving ? (
            <span
              className={cn(
                "size-1.5 rounded-full bg-[var(--rocko-warning)]",
                saving && "animate-pulse",
              )}
            />
          ) : path ? (
            <span
              className={cn(
                "size-1.5 rounded-full",
                offline ? "bg-[var(--rocko-warning)]" : "bg-[var(--rocko-success)]",
              )}
            />
          ) : null}
          {saving
            ? "Saving…"
            : dirty
              ? "Unsaved"
              : path
                ? offline
                  ? "Saved locally"
                  : "Saved"
                : null}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="Copy file contents"
            title={copied ? "Copied" : "Copy file contents"}
            disabled={!path}
            onClick={() => void copyContent()}
            className="grid size-7 place-items-center rounded-[6px] text-[var(--rocko-mid)] transition-colors hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copied ? (
              <Check className="size-3.5" strokeWidth={2} />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.9} />
            )}
          </button>
          <button
            type="button"
            aria-label="Download file"
            title="Download file"
            disabled={!path}
            onClick={downloadFile}
            className="grid size-7 place-items-center rounded-[6px] text-[var(--rocko-mid)] transition-colors hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="size-3.5" strokeWidth={1.9} />
          </button>
        </div>
      </div>
      {offline && (
        <p className="flex shrink-0 items-center gap-1.5 border-b border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-3 py-1.5 text-[11px] leading-relaxed text-[var(--rocko-warning-text)]">
          <CloudOff className="size-3 shrink-0" strokeWidth={2} />
          <span className="min-w-0 truncate">
            The sandbox is offline. Edits are saved to the workspace mirror.
          </span>
        </p>
      )}
      {error && (
        <p className="shrink-0 border-b border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-1.5 text-[11px] leading-relaxed text-[var(--rocko-danger-text)]">
          {error}
        </p>
      )}
      <div className="min-h-0 flex-1">
        {path ? (
          loading ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3, 4, 5].map((row) => (
                <div
                  key={row}
                  className="h-3 animate-pulse rounded-full bg-[var(--rocko-fill)]"
                  style={{ width: `${85 - row * 9}%` }}
                />
              ))}
            </div>
          ) : (
            <CodeMirror
              value={content}
              height="100%"
              theme="light"
              editable={editable}
              extensions={extensions}
              onChange={setContent}
              basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true }}
              className="rocko-file-editor h-full"
            />
          )
        ) : (
          <div className="grid h-full place-items-center px-4">
            <EmptyState
              icon={FileCode2}
              title="Open a file"
              body="Pick a file from the tree to view and edit it."
            />
          </div>
        )}
      </div>
    </div>
  );
}
