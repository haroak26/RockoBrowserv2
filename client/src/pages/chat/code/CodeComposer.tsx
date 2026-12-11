import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, ChevronDown, ImagePlus, Plus, Square, X } from "lucide-react";
import type { CodeMode, CodeModelOption } from "@shared/rocko-code/types";
import { IconButton } from "@/components/button";
import {
  COMPOSER_CONTROL,
  ComposerBox,
  RADIUS_CONTROL,
} from "@/components/rocko";
import {
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { cn } from "@/lib/utils";

export interface CodeComposerAttachment {
  id: string;
  name: string;
  mime: string;
  url: string;
}

export type CodeReasoningEffort = "low" | "high" | "max";

export interface CodeComposerSubmitOptions {
  reasoning: CodeReasoningEffort;
}

const MAX_ATTACHMENTS = 4;
const MAX_IMAGE_EDGE = 1400;
const MAX_FALLBACK_BYTES = 1_500_000;
const MAX_TOTAL_ATTACHMENT_CHARS = 4_000_000;

const REASONING_LABELS: Record<CodeReasoningEffort, string> = {
  low: "Low",
  high: "High",
  max: "Max",
};

const MODE_LABELS: Record<CodeMode, string> = {
  ask: "Ask",
  build: "Build",
  plan: "Plan",
};

function isReasoningEffort(value: string): value is CodeReasoningEffort {
  return value === "low" || value === "high" || value === "max";
}

function readFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function readImageAttachment(
  file: File,
): Promise<CodeComposerAttachment | null> {
  if (!file.type.startsWith("image/")) return null;
  const fallback = async (): Promise<CodeComposerAttachment | null> => {
    if (file.size > MAX_FALLBACK_BYTES) return null;
    try {
      return {
        id: newAttachmentId(),
        name: file.name,
        mime: file.type,
        url: await readFileDataUrl(file),
      };
    } catch {
      return null;
    }
  };
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    return fallback();
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return fallback();
    }
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return {
      id: newAttachmentId(),
      name: file.name,
      mime: "image/jpeg",
      url: canvas.toDataURL("image/jpeg", 0.82),
    };
  } catch {
    return fallback();
  }
}

function newAttachmentId(): string {
  return `attachment-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function SelectorMenu({
  open,
  anchorRef,
  minWidth,
  onClose,
  children,
}: {
  open: boolean;
  anchorRef: RefObject<HTMLDivElement | null>;
  minWidth: number;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open || typeof document === "undefined") return null;
  const rect = anchorRef.current?.getBoundingClientRect();
  if (!rect) return null;
  const width = Math.min(Math.max(minWidth, 160), window.innerWidth - 16);
  const left = Math.min(
    Math.max(8, rect.left),
    Math.max(8, window.innerWidth - width - 8),
  );
  return createPortal(
    <>
      <OpenDropdownBackdrop
        className="z-[90]"
        onClick={onClose}
      />
      <OpenDropdownMenu
        fixed
        side="top"
        align="left"
        style={{
          left,
          bottom: window.innerHeight - rect.top + 6,
          minWidth: width,
        }}
        className="z-[100] max-h-[min(60dvh,360px)] overflow-y-auto"
      >
        {children}
      </OpenDropdownMenu>
    </>,
    document.body,
  );
}

function ChipButton({
  children,
  onClick,
  open,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  open: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      title={title}
      className={cn(
        "flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-[7px] px-1.5 text-[11.5px] font-medium transition-colors",
        open
          ? "bg-[var(--rocko-fill)] text-[var(--rocko-fg)]"
          : "text-[var(--rocko-mid)] hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)]",
      )}
    >
      {children}
      <ChevronDown
        aria-hidden
        className={cn(
          "size-3 shrink-0 text-[var(--rocko-ghost)] transition-transform duration-300 ease-spring",
          open && "rotate-180",
        )}
        strokeWidth={2}
      />
    </button>
  );
}

export function CodeComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  disabled,
  models,
  model,
  onModelChange,
  mode,
  onModeChange,
  placeholder = "Ask Rocko Code to build, fix or explain…",
  rounded = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (
    attachments: CodeComposerAttachment[],
    options: CodeComposerSubmitOptions,
  ) => Promise<boolean | void> | boolean | void;
  onStop: () => void;
  busy: boolean;
  disabled: boolean;
  models: CodeModelOption[];
  model: string;
  onModelChange: (model: string) => void;
  mode: CodeMode;
  onModeChange: (mode: CodeMode) => void;
  placeholder?: string;
  /** More rounded shell, used by the app builder agent panel. */
  rounded?: boolean;
}) {
  const [modelOpen, setModelOpen] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [attachments, setAttachments] = useState<CodeComposerAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [readingFiles, setReadingFiles] = useState(false);
  const [reasoningState, setReasoningState] =
    useState<CodeReasoningEffort>("high");
  const [plusOpen, setPlusOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const plusRef = useRef<HTMLDivElement>(null);
  const selectedModel = models.find((entry) => entry.id === model);
  const canSend =
    value.trim().length > 0 && !disabled && !busy && !readingFiles;
  const controlRadius = rounded ? "rounded-full" : RADIUS_CONTROL;
  const modelRef = useRef<HTMLDivElement>(null);
  const reasoningRef = useRef<HTMLDivElement>(null);
  const modeRef = useRef<HTMLDivElement>(null);

  const reasoningEfforts = useMemo(() => {
    const efforts = selectedModel?.efforts ?? [];
    const usable = efforts.filter(isReasoningEffort);
    return usable.length > 0 ? usable : (["low", "high", "max"] as CodeReasoningEffort[]);
  }, [selectedModel]);

  const reasoning: CodeReasoningEffort = reasoningEfforts.includes(reasoningState)
    ? reasoningState
    : reasoningEfforts.includes("high")
      ? "high"
      : reasoningEfforts[reasoningEfforts.length - 1] ?? "high";

  const addFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      setAttachmentError(`You can attach up to ${MAX_ATTACHMENTS} images.`);
      return;
    }
    setAttachmentError(null);
    setReadingFiles(true);
    try {
      const picked = Array.from(fileList);
      const next: CodeComposerAttachment[] = [];
      let total = attachments.reduce(
        (sum, attachment) => sum + attachment.url.length,
        0,
      );
      for (const file of picked) {
        if (next.length >= remaining) break;
        const attachment = await readImageAttachment(file);
        if (!attachment) continue;
        if (total + attachment.url.length > MAX_TOTAL_ATTACHMENT_CHARS) continue;
        next.push(attachment);
        total += attachment.url.length;
      }
      if (next.length === 0) {
        setAttachmentError("Use a smaller PNG, JPG or WebP image.");
      } else if (next.length < picked.length) {
        setAttachmentError("Some files were skipped — images only, up to 4 MB.");
      }
      setAttachments((current) => [...current, ...next]);
    } finally {
      setReadingFiles(false);
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments((current) =>
      current.filter((attachment) => attachment.id !== id),
    );
    setAttachmentError(null);
  };

  const submit = async () => {
    if (!canSend) return;
    const accepted = await onSubmit(attachments, { reasoning });
    if (accepted !== false) {
      setAttachments([]);
      setAttachmentError(null);
      setPlusOpen(false);
    }
  };

  const attachmentRow =
    attachments.length > 0 ? (
      <div className="mb-2 flex flex-wrap items-end gap-2 px-1">
        {attachments.map((attachment) => (
          <div
            key={attachment.id}
            className="relative size-[56px] shrink-0 overflow-hidden rounded-[10px] bg-[var(--rocko-fill)]"
          >
            <img
              src={attachment.url}
              alt={attachment.name}
              className="size-full object-cover"
            />
            <button
              type="button"
              onClick={() => removeAttachment(attachment.id)}
              aria-label={`Remove ${attachment.name}`}
              className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-[color-mix(in_srgb,var(--rocko-fg)_55%,transparent)] text-[var(--rocko-bg)] transition-opacity duration-150 hover:opacity-80"
            >
              <X className="size-3" strokeWidth={2.4} />
            </button>
          </div>
        ))}
      </div>
    ) : undefined;

  return (
    <div className="w-full">
      {attachmentRow}
      {attachmentError && (
        <p className="mb-1.5 px-1 text-[11px] leading-relaxed text-[var(--rocko-danger-text)]">
          {attachmentError}
        </p>
      )}
      <ComposerBox
        value={value}
        onChange={onChange}
        onSubmit={() => void submit()}
        placeholder={placeholder}
        disabled={disabled}
        minHeight={64}
        design="filled"
        shellClassName={rounded ? "rounded-[var(--rocko-radius)]" : undefined}
        footer={
          <div className="ml-auto flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(event) => {
                void addFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <div ref={plusRef} className="relative">
              <IconButton
                type="button"
                design="ghost"
                size="md"
                className={cn(
                  COMPOSER_CONTROL,
                  controlRadius,
                  "text-[var(--rocko-mid)] hover:text-[var(--rocko-fg)]",
                )}
                disabled={
                  disabled || busy || readingFiles || attachments.length >= MAX_ATTACHMENTS
                }
                onClick={() => setPlusOpen((open) => !open)}
                aria-expanded={plusOpen}
                aria-haspopup="menu"
                aria-label="Add an attachment"
                title="Add an attachment"
              >
                <Plus
                  className={cn(
                    "size-4 origin-center transition-transform duration-300 ease-spring",
                    plusOpen && "rotate-45",
                  )}
                  strokeWidth={2}
                />
              </IconButton>
              <SelectorMenu
                open={plusOpen}
                anchorRef={plusRef}
                minWidth={220}
                onClose={() => setPlusOpen(false)}
              >
                <OpenDropdownItem
                  onClick={() => {
                    setPlusOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <span className="flex items-center gap-2">
                    <ImagePlus className="size-3.5" strokeWidth={1.8} />
                    Attach image
                  </span>
                </OpenDropdownItem>
                {attachments.length > 0 && (
                  <OpenDropdownItem
                    onClick={() => {
                      setAttachments([]);
                      setAttachmentError(null);
                      setPlusOpen(false);
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <X className="size-3.5" strokeWidth={2} />
                      Clear attachments
                    </span>
                  </OpenDropdownItem>
                )}
              </SelectorMenu>
            </div>
            {busy ? (
              <IconButton
                type="button"
                design="brand"
                size="md"
                className={cn(COMPOSER_CONTROL, controlRadius)}
                aria-label="Stop Rocko Code"
                onClick={onStop}
              >
                <Square className="size-3.5 fill-current" strokeWidth={2} />
              </IconButton>
            ) : (
              <IconButton
                type="button"
                design={rounded ? "ghost" : "brand"}
                size="md"
                className={cn(
                  COMPOSER_CONTROL,
                  controlRadius,
                  rounded &&
                    "bg-[var(--rocko-fg)] text-[var(--rocko-bg)] hover:bg-[color-mix(in_srgb,var(--rocko-fg)_86%,transparent)] hover:text-[var(--rocko-bg)]",
                )}
                aria-label="Send message"
                disabled={!canSend}
                onClick={() => void submit()}
              >
                <ArrowUp className="size-4" strokeWidth={2.4} />
              </IconButton>
            )}
          </div>
        }
      />
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <div ref={modelRef} className="relative min-w-0">
          <ChipButton
            open={modelOpen}
            title="Model"
            onClick={() => setModelOpen((open) => !open)}
          >
            <span className="max-w-[132px] truncate max-sm:max-w-[92px]">
              {selectedModel?.label ?? model}
            </span>
          </ChipButton>
          <SelectorMenu
            open={modelOpen}
            anchorRef={modelRef}
            minWidth={210}
            onClose={() => setModelOpen(false)}
          >
            {models.map((entry) => (
              <OpenDropdownItem
                key={entry.id}
                selected={entry.id === model}
                onClick={() => {
                  onModelChange(entry.id);
                  setModelOpen(false);
                }}
              >
                {entry.label}
              </OpenDropdownItem>
            ))}
          </SelectorMenu>
        </div>
        {reasoningEfforts.length > 0 && (
          <div ref={reasoningRef} className="relative">
            <ChipButton
              open={reasoningOpen}
              title={`Reasoning: ${REASONING_LABELS[reasoning]}`}
              onClick={() => setReasoningOpen((open) => !open)}
            >
              {REASONING_LABELS[reasoning]}
            </ChipButton>
            <SelectorMenu
              open={reasoningOpen}
              anchorRef={reasoningRef}
              minWidth={160}
              onClose={() => setReasoningOpen(false)}
            >
              {reasoningEfforts.map((effort) => (
                <OpenDropdownItem
                  key={effort}
                  selected={effort === reasoning}
                  onClick={() => {
                    setReasoningState(effort);
                    setReasoningOpen(false);
                  }}
                >
                  {REASONING_LABELS[effort]} reasoning
                </OpenDropdownItem>
              ))}
            </SelectorMenu>
          </div>
        )}
        <div ref={modeRef} className="relative ml-auto">
          <ChipButton
            open={modeOpen}
            title="Mode"
            onClick={() => setModeOpen((open) => !open)}
          >
            {MODE_LABELS[mode]}
          </ChipButton>
          <SelectorMenu
            open={modeOpen}
            anchorRef={modeRef}
            minWidth={200}
            onClose={() => setModeOpen(false)}
          >
            <OpenDropdownItem
              selected={mode === "ask"}
              onClick={() => {
                onModeChange("ask");
                setModeOpen(false);
              }}
            >
              Ask · answer questions
            </OpenDropdownItem>
            <OpenDropdownItem
              selected={mode === "build"}
              onClick={() => {
                onModeChange("build");
                setModeOpen(false);
              }}
            >
              Build · edit the repo
            </OpenDropdownItem>
            <OpenDropdownItem
              selected={mode === "plan"}
              onClick={() => {
                onModeChange("plan");
                setModeOpen(false);
              }}
            >
              Plan · read-only
            </OpenDropdownItem>
          </SelectorMenu>
        </div>
      </div>
    </div>
  );
}
