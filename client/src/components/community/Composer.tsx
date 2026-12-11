import { useEffect, useRef, useState, type Ref } from "react";
import { ArrowUp, Check, ChevronDown, Command, Paperclip, X } from "lucide-react";
import { AddCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn, isEventWithin } from "@/lib/utils";
import type { DemoAttachment } from "@/lib/community-demo";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

const NEUTRAL_TAG_COLOR = "#667085";

function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const value = parseInt(full.slice(0, 6) || "000000", 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Shared composer used by the feed (new post), post details (new comment) and
 * the inline reply box. Attachment previews sit above the card, followed by
 * the writing area and a footer with the attachment control and the submit
 * button. Sizes are fixed so the template looks the same on every screen.
 */
export function Composer({
  value,
  onChange,
  placeholder,
  submitLabel,
  onSubmit,
  attachments = [],
  onAttachFiles,
  onRemoveAttachment,
  rows = 2,
  size = "xs",
  submitOnEnter = false,
  autoFocus = false,
  allowAttachments = true,
  tags,
  disabledTags = [],
  tag,
  tagColor,
  onTagChange,
  title,
  onTitleChange,
  titlePlaceholder = "Title",
  titleRef,
  inputRef,
  containerRef,
  className,
  footerClassName,
  tagChipClassName,
  allowAnonymous = false,
  identity = "me",
  onIdentityChange,
  submitting = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  submitLabel: string;
  onSubmit?: () => void;
  attachments?: DemoAttachment[];
  onAttachFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  rows?: number;
  size?: "xs" | "sm";
  submitOnEnter?: boolean;
  autoFocus?: boolean;
  allowAttachments?: boolean;
  /** Feed posts can be filed under one of the community's topics. */
  tags?: string[];
  /** Stacks that stay visible in the picker but cannot be chosen. */
  disabledTags?: string[];
  tag?: string;
  /** Assigned palette colour for the selected stack, used for the preview pill. */
  tagColor?: string;
  onTagChange?: (tag: string) => void;
  /** Feed posts get a dedicated title above the body, split off by a divider. */
  title?: string;
  onTitleChange?: (value: string) => void;
  titlePlaceholder?: string;
  titleRef?: Ref<HTMLInputElement>;
  inputRef?: Ref<HTMLTextAreaElement>;
  containerRef?: Ref<HTMLDivElement>;
  className?: string;
  /** Extra classes for the footer controls row (spacing tweaks per surface). */
  footerClassName?: string;
  /** Extra classes for the stack chip (height tweaks per surface). */
  tagChipClassName?: string;
  /** Whether the community lets members post anonymously. */
  allowAnonymous?: boolean;
  /** Who the post is attributed to. Defaults to the signed-in member. */
  identity?: "me" | "anon";
  onIdentityChange?: (identity: "me" | "anon") => void;
  /** True while the post is being sent; blocks a second submit. */
  submitting?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const tagTriggerRef = useRef<HTMLButtonElement | null>(null);
  const tagMenuRef = useRef<HTMLDivElement | null>(null);
  const identityTriggerRef = useRef<HTMLButtonElement | null>(null);
  const identityMenuRef = useRef<HTMLDivElement | null>(null);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [identityMenuOpen, setIdentityMenuOpen] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const thumbSize = "h-20 w-20";
  const chipHeight = "h-20";
  const showTagPicker = Boolean(tags && tags.length > 0 && onTagChange);
  const showIdentityPicker = Boolean(allowAnonymous && onIdentityChange);
  const anonymous = identity === "anon";

  useEffect(() => {
    if (!tagMenuOpen && !identityMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      /* `isEventWithin` instead of `contains(event.target)`: inside the embed's
         shadow root the target retargets to the shadow host, which turns every
         press on the menu itself into an "outside" press and closes it before
         the option can be chosen. */
      if (
        tagMenuOpen &&
        !(tagTriggerRef.current && isEventWithin(event, tagTriggerRef.current)) &&
        !(tagMenuRef.current && isEventWithin(event, tagMenuRef.current))
      ) {
        setTagMenuOpen(false);
      }
      if (
        identityMenuOpen &&
        !(identityTriggerRef.current && isEventWithin(event, identityTriggerRef.current)) &&
        !(identityMenuRef.current && isEventWithin(event, identityMenuRef.current))
      ) {
        setIdentityMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setTagMenuOpen(false);
        setIdentityMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [tagMenuOpen, identityMenuOpen]);

  return (
    <div ref={containerRef} className={cn("relative flex flex-col gap-2.5", className)}>
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((attachment) => {
            const showImage = attachment.kind === "image" && !brokenImages[attachment.id];
            return (
              <div key={attachment.id} className="group relative">
                {showImage ? (
                  <img
                    src={attachment.url}
                    alt={attachment.name}
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [attachment.id]: true }))
                    }
                    className={cn("rounded-[10px] object-cover", thumbSize)}
                  />
                ) : (
                  <span
                    className={cn(
                      "inline-flex max-w-[180px] items-center gap-1.5 rounded-[10px] border border-[var(--c-border)] bg-[var(--c-surface)] px-2.5 text-[11.5px] font-medium text-[var(--c-muted)]",
                      chipHeight,
                    )}
                  >
                    <Paperclip size={12} strokeWidth={2} className="shrink-0" />
                    <span className="truncate">{attachment.name}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveAttachment?.(attachment.id)}
                  aria-label={`Remove ${attachment.name}`}
                  title="Remove"
                  className="absolute inset-0 grid place-items-center rounded-[10px] bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <X size={size === "xs" ? 16 : 18} strokeWidth={2.5} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div
        className={cn(
          "overflow-hidden border border-[var(--c-border)] bg-[var(--c-panel)] shadow-[var(--c-shadow-card)]",
          size === "xs" ? "rounded-[20px]" : "rounded-[18px]",
        )}
      >
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length > 0) onAttachFiles?.(files);
            event.target.value = "";
          }}
        />

        {onTitleChange && (
          <>
            <div className="px-3.5 pb-2 pt-2.5">
              <input
                ref={titleRef}
                type="text"
                value={title ?? ""}
                onChange={(event) => onTitleChange(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault();
                    onSubmit?.();
                  }
                }}
                placeholder={titlePlaceholder}
                aria-label={titlePlaceholder}
                className={cn(
                  "block w-full bg-transparent font-sans font-[470] tracking-[-0.01em] text-[var(--c-fg)] outline-none placeholder:text-[var(--c-faint)]",
                  size === "xs" ? "text-[14px]" : "text-[14.5px]",
                )}
              />
            </div>
            <div
              aria-hidden
              className="mx-3.5 h-px shrink-0 bg-[var(--c-border)]"
            />
          </>
        )}

        <div className={cn("px-3.5 pb-2.5", onTitleChange ? "pt-2" : "pt-2.5")}>
          <textarea
            ref={inputRef}
            rows={rows}
            value={value}
            autoFocus={autoFocus}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              const mod = event.metaKey || event.ctrlKey;
              if (mod && event.key === "Enter") {
                event.preventDefault();
                onSubmit?.();
                return;
              }
              if (mod && (event.key === "a" || event.key === "A")) {
                if (!allowAttachments) return;
                event.preventDefault();
                fileRef.current?.click();
                return;
              }
              if (submitOnEnter && event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                onSubmit?.();
              }
            }}
            placeholder={placeholder}
            className={cn(
              "block min-h-[42px] w-full resize-none bg-transparent font-sans font-[470] text-[var(--c-fg)] outline-none placeholder:text-[var(--c-faint)]",
              size === "xs" ? "text-[13px] leading-[1.6]" : "text-[13.5px] leading-[1.65]",
            )}
          />
        </div>

        <div className={cn("flex items-center gap-1 p-1.5", footerClassName)}>
          {showIdentityPicker && (
            <button
              ref={identityTriggerRef}
              type="button"
              onClick={() => {
                setIdentityMenuOpen((open) => !open);
                setTagMenuOpen(false);
              }}
              aria-haspopup="listbox"
              aria-expanded={identityMenuOpen}
              aria-label="Choose how to publish this thread"
              title="Choose how to publish this thread"
              className={cn(
                "inline-flex h-7 min-w-0 max-w-[160px] items-center gap-1 rounded-full px-2 text-[11px] font-medium leading-none transition-colors sm:h-6",
                "bg-[var(--c-surface)] text-[var(--c-muted)] hover:text-[var(--c-fg)]",
                identityMenuOpen && "text-[var(--c-fg)]",
              )}
            >
              <span className="truncate leading-[1.45]">{anonymous ? "Anonymous" : "As me"}</span>
              <ChevronDown
                size={11}
                strokeWidth={2.4}
                className={cn(
                  "shrink-0 transition-transform duration-200",
                  identityMenuOpen && "rotate-180",
                )}
              />
            </button>
          )}
          {showTagPicker && (
            <button
              ref={tagTriggerRef}
              type="button"
              onClick={() => {
                setTagMenuOpen((open) => !open);
                setIdentityMenuOpen(false);
              }}
              aria-haspopup="listbox"
              aria-expanded={tagMenuOpen}
              aria-label="Choose a tag"
              title="Choose a tag"
              className={cn(
                "inline-flex h-7 min-w-0 max-w-[160px] items-center gap-1 rounded-full px-2 text-[11px] font-medium leading-none transition-colors sm:h-6",
                !tag &&
                  "bg-[var(--c-surface)] text-[var(--c-muted)] hover:text-[var(--c-fg)]",
                !tag && tagMenuOpen && "text-[var(--c-fg)]",
                tagChipClassName,
              )}
              style={
                tag
                  ? {
                      background: withAlpha(tagColor || NEUTRAL_TAG_COLOR, 0.1),
                      color: `color-mix(in srgb, ${tagColor || NEUTRAL_TAG_COLOR} 74%, var(--c-fg) 26%)`,
                    }
                  : undefined
              }
            >
              <span className="truncate leading-[1.45]">{tag || "Tag"}</span>
              <ChevronDown
                size={11}
                strokeWidth={2.4}
                className={cn(
                  "shrink-0 transition-transform duration-200",
                  tagMenuOpen && "rotate-180",
                )}
              />
            </button>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {allowAttachments && (
              <>
                <span
                  aria-hidden
                  className="mr-0.5 hidden select-none items-center gap-0.5 text-[10.5px] font-medium leading-none text-[var(--c-faint)] sm:inline-flex"
                >
                  {isMac ? <Command size={10} strokeWidth={2.2} className="shrink-0" /> : <span>Ctrl</span>}
                  <span className="leading-none">+</span>
                  <span className="leading-none">A</span>
                </span>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  aria-label="Add an attachment"
                  title="Add an attachment"
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center rounded-full text-[var(--c-muted)] transition-colors hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]",
                    size === "xs" ? "h-8 w-8 sm:h-7 sm:w-7" : "h-7 w-7 sm:h-6 sm:w-6",
                  )}
                >
                  <HugeiconsIcon icon={AddCircleIcon} size={size === "xs" ? 16 : 15} strokeWidth={1.7} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onSubmit}
              disabled={submitting}
              aria-label={submitting ? "Creating thread…" : submitLabel}
              title={submitting ? "Creating thread…" : submitLabel}
              aria-busy={submitting}
              className={cn(
                "inline-flex shrink-0 items-center justify-center rounded-full transition-opacity hover:opacity-90",
                submitting && "cursor-progress opacity-60",
                size === "xs" ? "h-8 w-8 sm:h-7 sm:w-7" : "h-7 w-7 sm:h-6 sm:w-6",
              )}
              style={{ background: "var(--c-button)", color: "var(--c-button-contrast)" }}
            >
              <ArrowUp size={size === "xs" ? 14 : 12} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </div>

      {showIdentityPicker && identityMenuOpen && (
        <div
          ref={identityMenuRef}
          role="listbox"
          aria-label="Choose how to publish this thread"
          className="absolute left-2.5 z-30 flex max-h-[260px] w-[190px] flex-col gap-1 overflow-y-auto rounded-[14px] border border-[var(--c-border)] bg-[var(--c-panel)] p-1 shadow-[var(--c-shadow-lift)]"
          style={{ bottom: size === "xs" ? 46 : 42 }}
        >
          {(
            [
              { value: "me", label: "As me" },
              { value: "anon", label: "Anonymous" },
            ] as const
          ).map((option) => {
            const selected = (option.value === "anon") === anonymous;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onIdentityChange?.(option.value);
                  setIdentityMenuOpen(false);
                }}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] font-medium transition-colors",
                  selected
                    ? "bg-[var(--c-surface)] text-[var(--c-fg)]"
                    : "text-[var(--c-muted)] hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {selected && (
                  <Check size={13} strokeWidth={2.4} className="shrink-0 text-[var(--c-faint)]" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {showTagPicker && tagMenuOpen && (
        <div
          ref={tagMenuRef}
          role="listbox"
          aria-label="Choose a tag"
          className="absolute left-2.5 z-30 flex max-h-[260px] w-[190px] flex-col gap-1 overflow-y-auto rounded-[14px] border border-[var(--c-border)] bg-[var(--c-panel)] p-1 shadow-[var(--c-shadow-lift)]"
          style={{ bottom: size === "xs" ? 46 : 42 }}
        >
          <button
            type="button"
            role="option"
            aria-selected={!tag}
            onClick={() => {
              onTagChange?.("");
              setTagMenuOpen(false);
            }}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] font-medium transition-colors",
              !tag
                ? "bg-[var(--c-surface)] text-[var(--c-fg)]"
                : "text-[var(--c-muted)] hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]",
            )}
          >
            <span className="min-w-0 flex-1 truncate">No tag</span>
            {!tag && <Check size={13} strokeWidth={2.4} className="shrink-0 text-[var(--c-faint)]" />}
          </button>
          <div aria-hidden className="mx-1 h-px shrink-0 bg-[var(--c-border)]" />
          {tags?.map((option) => {
            const selected = option === tag;
            const disabled = disabledTags.includes(option);
            return (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={selected}
                aria-disabled={disabled}
                disabled={disabled}
                title={disabled ? "Threads are disabled in this tag" : undefined}
                onClick={() => {
                  if (disabled) return;
                  onTagChange?.(option);
                  setTagMenuOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] font-medium transition-colors",
                  selected
                    ? "bg-[var(--c-surface)] text-[var(--c-fg)]"
                    : "text-[var(--c-muted)] hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]",
                  disabled && "cursor-not-allowed opacity-45 hover:bg-transparent hover:text-[var(--c-muted)]",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{option}</span>
                {disabled ? (
                  <span className="shrink-0 text-[10.5px] font-medium text-[var(--c-faint)]">
                    Disabled
                  </span>
                ) : selected ? (
                  <Check size={13} strokeWidth={2.4} className="shrink-0 text-[var(--c-faint)]" />
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
