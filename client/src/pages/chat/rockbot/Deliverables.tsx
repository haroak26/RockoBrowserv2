import { useEffect, useMemo, useState } from "react";
import { Code2, Eye, ExternalLink, Pencil, Save, X } from "lucide-react";
import type { RockbotFileWire } from "@shared/rockbot/events";
import { Button, IconButton } from "@/components/button";
import { RockoModal } from "@/components/rocko";
import { cn } from "@/lib/utils";
import { MarkdownText } from "../MarkdownText";
import { FileCard, FileTypeIcon } from "./FileCard";

type ViewMode = "preview" | "source" | "edit";

function isMarkdown(file: RockbotFileWire): boolean {
  return /\.(?:md|markdown)$/i.test(file.path) || /markdown/i.test(file.mime);
}

function isPlainText(file: RockbotFileWire): boolean {
  return (
    isMarkdown(file) ||
    file.mime.startsWith("text/") ||
    /\.(?:txt|csv|json|ya?ml|toml|xml|html|css|js|jsx|ts|tsx|py|rb|go|rs|java|c|cpp|h|sh)$/i.test(
      file.path,
    )
  );
}

function FileViewer({
  file,
  onClose,
}: {
  file: RockbotFileWire;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<ViewMode>("preview");
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const editable = isPlainText(file);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setMessage("");
    setMode(isMarkdown(file) ? "preview" : "source");
    fetch(`/api/rocko/files?path=${encodeURIComponent(file.path)}`, {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as {
          content?: unknown;
          message?: unknown;
        };
        if (!response.ok || typeof body.content !== "string") {
          throw new Error(
            typeof body.message === "string"
              ? body.message
              : "This file cannot be previewed here.",
          );
        }
        return body.content;
      })
      .then((value) => {
        if (cancelled) return;
        setContent(value);
        setDraft(value);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setMessage(
          error instanceof Error ? error.message : "This file cannot be previewed here.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [file]);

  const save = () => {
    if (saving) return;
    setSaving(true);
    setMessage("");
    fetch("/api/rocko/files", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: file.path, content: draft }),
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as {
          message?: unknown;
        };
        if (!response.ok) {
          throw new Error(
            typeof body.message === "string" ? body.message : "Could not save the file.",
          );
        }
        setContent(draft);
        setMode(isMarkdown(file) ? "preview" : "source");
      })
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : "Could not save the file.");
      })
      .finally(() => setSaving(false));
  };

  const tabs = useMemo(
    () =>
      [
        ...(isMarkdown(file) ? ([["preview", "Preview"]] as const) : []),
        ["source", "Source"],
        ...(editable ? ([["edit", "Edit"]] as const) : []),
      ] as const,
    [editable, file],
  );

  return (
    <div className="flex max-h-[84dvh] min-h-[320px] flex-col">
      <div className="flex min-w-0 items-center gap-2.5 border-b border-[var(--rocko-border)] px-4 py-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)]">
          <FileTypeIcon file={file} />
        </span>
        <span className="min-w-0 flex-1">
          <span
            id="rocko-file-viewer-title"
            className="block truncate text-[13px] font-medium text-[var(--rocko-ink-soft)]"
          >
            {file.display_name}
          </span>
          <span className="mt-0.5 block truncate text-[10.5px] text-[var(--rocko-faint)]">
            {file.path}
          </span>
        </span>
        {file.url ? (
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-1 text-[10.5px] font-medium text-[var(--rocko-mid)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]"
          >
            Open
            <ExternalLink className="size-3" strokeWidth={2} />
          </a>
        ) : null}
        <IconButton
          design="ghost"
          size="xs"
          aria-label="Close file"
          onClick={onClose}
          className="text-[var(--rocko-faint)] hover:text-[var(--rocko-fg)]"
        >
          <X className="size-3.5" strokeWidth={2} />
        </IconButton>
      </div>

      {tabs.length > 1 ? (
        <div className="flex items-center gap-1 border-b border-[var(--rocko-border)] px-3 py-1.5">
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={cn(
                "inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[10.5px] font-medium transition-colors",
                mode === value
                  ? "bg-[var(--rocko-soft)] text-[var(--rocko-fg)]"
                  : "text-[var(--rocko-muted)] hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]",
              )}
            >
              {value === "preview" ? (
                <Eye className="size-3" strokeWidth={2} />
              ) : value === "source" ? (
                <Code2 className="size-3" strokeWidth={2} />
              ) : (
                <Pencil className="size-3" strokeWidth={2} />
              )}
              {label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {status === "loading" ? (
          <p className="px-4 py-6 text-[12.5px] text-[var(--rocko-muted)]">Loading file…</p>
        ) : status === "error" ? (
          <div className="px-4 py-6">
            <p className="text-[12.5px] leading-[1.5] text-[var(--rocko-muted)]">{message}</p>
            {file.url ? (
              <a
                href={file.url}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-2 inline-flex text-[12px] font-medium text-[var(--rocko-fg)] underline decoration-[var(--rocko-line-strong)] underline-offset-2"
              >
                Open the original file
              </a>
            ) : null}
          </div>
        ) : mode === "edit" ? (
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            spellCheck={false}
            className="min-h-[46dvh] w-full resize-none bg-transparent px-4 py-3 font-mono text-[12px] leading-[1.6] text-[var(--rocko-fg)] outline-none"
          />
        ) : mode === "preview" ? (
          <div className="px-4 py-3">
            <MarkdownText text={content} />
          </div>
        ) : (
          <pre className="whitespace-pre-wrap break-words px-4 py-3 font-mono text-[12px] leading-[1.6] text-[var(--rocko-ink-soft)] [overflow-wrap:anywhere]">
            {content || "(empty file)"}
          </pre>
        )}
      </div>

      <div className="flex min-h-[48px] items-center justify-between gap-3 border-t border-[var(--rocko-border)] px-4 py-2">
        <span className="min-w-0 truncate text-[10.5px] text-[var(--rocko-faint)]">
          {message || (mode === "edit" ? "Changes save back to Rocko's workspace." : "")}
        </span>
        {mode === "edit" ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDraft(content)}
              disabled={saving || draft === content}
              className="rounded-[6px] px-2 py-1 text-[10.5px] font-medium text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)] disabled:opacity-50"
            >
              Reset
            </button>
            <Button
              type="button"
              design="primary"
              size="xs"
              onClick={save}
              disabled={saving || draft === content}
              isLoading={saving}
            >
              <Save className="size-3" strokeWidth={2} />
              Save
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Deliverables({ files }: { files: RockbotFileWire[] }) {
  const [openPath, setOpenPath] = useState<string | null>(null);
  const unique = useMemo(() => {
    const seen = new Set<string>();
    return files.filter((file) => {
      if (seen.has(file.path)) return false;
      seen.add(file.path);
      return true;
    });
  }, [files]);
  const openFile = unique.find((file) => file.path === openPath) ?? null;
  if (unique.length === 0) return null;
  return (
    <>
      <section className="marco-step-in mt-4 min-w-0">
        <p className="text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
          Files
        </p>
        <div className="mt-2 grid gap-1.5">
          {unique.map((file) => (
            <FileCard
              key={`${file.path}:${file.display_name}`}
              file={file}
              onOpen={isPlainText(file) ? () => setOpenPath(file.path) : undefined}
            />
          ))}
        </div>
      </section>
      <RockoModal
        open={openFile !== null}
        onClose={() => setOpenPath(null)}
        className="max-w-[860px] overflow-hidden p-0"
        labelledBy="rocko-file-viewer-title"
      >
        {openFile ? <FileViewer file={openFile} onClose={() => setOpenPath(null)} /> : null}
      </RockoModal>
    </>
  );
}
