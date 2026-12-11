import { useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import type { RockbotFileWire } from "@shared/rockbot/events";
import { IconButton } from "@/components/button";
import { bytesLabel } from "./labels";

export function FileTypeIcon({ file }: { file: RockbotFileWire }) {
  const target = `${file.display_name} ${file.mime}`.toLowerCase();
  if (/\.(?:png|jpe?g|gif|webp|svg)$/.test(target) || target.includes("image/")) {
    return <FileImage className="size-3.5 text-[var(--rocko-mid)]" strokeWidth={1.8} />;
  }
  if (/\.(?:csv|xlsx?|numbers)$/.test(target) || target.includes("spreadsheet")) {
    return <FileSpreadsheet className="size-3.5 text-[var(--rocko-mid)]" strokeWidth={1.8} />;
  }
  if (/\.(?:zip|tar|gz|rar|7z)$/.test(target) || target.includes("archive")) {
    return <FileArchive className="size-3.5 text-[var(--rocko-mid)]" strokeWidth={1.8} />;
  }
  if (/\.(?:ts|tsx|js|jsx|py|rb|go|rs|java|c|cpp|h|sh|json|ya?ml|toml|html|css)$/.test(target)) {
    return <FileCode2 className="size-3.5 text-[var(--rocko-mid)]" strokeWidth={1.8} />;
  }
  if (/\.(?:md|markdown|txt|pdf|docx?|pptx?)$/.test(target)) {
    return <FileText className="size-3.5 text-[var(--rocko-mid)]" strokeWidth={1.8} />;
  }
  return <File className="size-3.5 text-[var(--rocko-mid)]" strokeWidth={1.8} />;
}

export function FileCard({
  file,
  onOpen,
}: {
  file: RockbotFileWire;
  onOpen?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-[10px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-3 py-2 shadow-xs">
      <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-[var(--rocko-fill)]">
        <FileTypeIcon file={file} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium text-[var(--rocko-ink-soft)]">
          {file.display_name}
        </span>
        <span className="mt-0.5 block truncate text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
          {bytesLabel(file.size)} · {file.mime}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5">
        <IconButton
          design="ghost"
          size="xs"
          aria-label={copied ? "Path copied" : "Copy path"}
          onClick={() => {
            void navigator.clipboard
              ?.writeText(file.path)
              .then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1_400);
              })
              .catch(() => setCopied(false));
          }}
          className="text-[var(--rocko-faint)] hover:text-[var(--rocko-fg)]"
        >
          {copied ? (
            <Check className="size-3.5" strokeWidth={2} />
          ) : (
            <Copy className="size-3.5" strokeWidth={1.8} />
          )}
        </IconButton>
        {onOpen ? (
          <IconButton
            design="ghost"
            size="xs"
            aria-label={`Open ${file.display_name}`}
            onClick={onOpen}
            className="text-[var(--rocko-faint)] hover:text-[var(--rocko-fg)]"
          >
            <ArrowUpRight className="size-3.5" strokeWidth={2} />
          </IconButton>
        ) : file.url ? (
          <IconButton
            design="ghost"
            size="xs"
            aria-label={`Open ${file.display_name}`}
            onClick={() => window.open(file.url, "_blank", "noopener,noreferrer")}
            className="text-[var(--rocko-faint)] hover:text-[var(--rocko-fg)]"
          >
            <ArrowUpRight className="size-3.5" strokeWidth={2} />
          </IconButton>
        ) : null}
      </span>
    </div>
  );
}
