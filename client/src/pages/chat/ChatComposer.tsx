import { type FormEvent, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { AnimatePresence } from "framer-motion";
import { ArrowUp, Plus, Square } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Add01Icon,
  ArrowLeftFromLineIcon,
  Cancel01Icon,
  File02Icon,
  Folder02Icon,
  Globe02Icon,
  ImageAdd01Icon,
  LibraryIcon,
  TelescopeIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { IconButton } from "@/components/button";
import { COMPOSER_CONTROL } from "@/components/rocko";
import { OpenDropdownItem, OpenDropdownMenu } from "@/components/open-dropdown";
import { cn } from "@/lib/utils";
import {
  attachmentExtension,
  formatAttachmentSize,
  loadAttachmentLibrary,
  type AttachmentLibraryItem,
} from "./chat-attachments";
import { loadProjects, type Project } from "./project-data";

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (
    value: string,
    files: File[],
    options?: { deepResearch?: boolean; projectId?: string; computerMode?: boolean },
  ) => Promise<boolean> | boolean | void;
  onStop?: () => void;
  disabled?: boolean;
  busy?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  className?: string;
  /** Hide attachments and slash commands for simpler prompt surfaces. */
  showTools?: boolean;
  /** Which side the plus menu opens on. */
  menuPlacement?: "top" | "bottom";
  onDeepResearchChange?: (enabled: boolean) => void;
}

interface ComposerAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
  kind: "image" | "file";
  url?: string;
  file?: File;
}

function attachmentTypeLabel(attachment: ComposerAttachment): string {
  const extension = attachment.name.split(".").pop()?.trim();
  if (extension && extension !== attachment.name) return extension.toUpperCase();
  const fromMime = attachment.type.split("/").pop()?.trim();
  return fromMime ? fromMime.toUpperCase() : "FILE";
}

const MAX_ATTACHMENTS = 6;

const COMPOSER_BUTTON_RADIUS = "rounded-[var(--rocko-radius-control)]";

const SLASH_COMMANDS = [
  {
    command: "/routines",
    label: "Routines",
    description: "Create a scheduled routine with Rocko",
  },
  {
    command: "/computer",
    label: "Computer",
    description: "Let Rocko use a live cloud browser",
  },
];

function newAttachmentId(): string {
  return `attachment-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function siteMeta(site: string): { name: string; domain: string } {
  try {
    const url = new URL(site.includes("://") ? site : `https://${site}`);
    const hostname = url.hostname.replace(/^www\./i, "");
    const label = hostname.split(".")[0] || hostname;
    return {
      name: label.charAt(0).toUpperCase() + label.slice(1),
      domain: hostname,
    };
  } catch {
    return { name: site, domain: site };
  }
}

function SiteFavicon({
  domain,
  size = "md",
}: {
  domain: string;
  size?: "sm" | "md";
}) {
  const [index, setIndex] = useState(0);
  const sources = [
    `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${domain}`)}&size=64`,
    `https://${domain}/favicon.ico`,
  ];
  const source = sources[index];

  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden",
        size === "sm" ? "size-6" : "size-8",
      )}
    >
      <HugeiconsIcon
        icon={Globe02Icon}
        size={size === "sm" ? 12 : 15}
        strokeWidth={1.7}
        className="text-[var(--rocko-muted)]"
      />
      {source ? (
        <img
          src={source}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-contain"
          onError={() => setIndex((current) => current + 1)}
        />
      ) : null}
    </span>
  );
}

function MenuBackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Back"
      className="grid size-7 shrink-0 place-items-center rounded-[7px] text-[var(--rocko-mid-soft)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]"
    >
      <HugeiconsIcon icon={ArrowLeftFromLineIcon} size={14} strokeWidth={1.8} />
    </button>
  );
}

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  disabled = false,
  busy = false,
  autoFocus = false,
  placeholder = "Ask Anything...",
  className,
  showTools = true,
  menuPlacement = "top",
  onDeepResearchChange,
}: ChatComposerProps) {
  const [, navigate] = useLocation();
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [searchSites, setSearchSites] = useState<string[]>([]);
  const [menuView, setMenuView] = useState<
    "menu" | "library" | "sites" | "projects"
  >("menu");
  const [siteValue, setSiteValue] = useState("");
  const [libraryItems, setLibraryItems] = useState<AttachmentLibraryItem[]>([]);
  const [librarySelected, setLibrarySelected] = useState<string[]>([]);
  const [libraryAdding, setLibraryAdding] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectSelection, setProjectSelection] = useState<string | null>(null);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [deepResearch, setDeepResearch] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const autoFocusOnMount = useRef(
    autoFocus &&
      (typeof window === "undefined" ||
        typeof window.matchMedia !== "function" ||
        window.matchMedia("(pointer: fine)").matches),
  ).current;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<string[]>([]);
  const hasContent = value.trim().length > 0 || attachments.length > 0;
  const canSend = hasContent && !disabled && !busy;
  const slashQuery =
    showTools && /^\/[a-z]*$/i.test(value) ? value.slice(1).toLowerCase() : null;
  const commandMatches =
    slashQuery === null
      ? []
      : SLASH_COMMANDS.filter((command) =>
          command.command.slice(1).startsWith(slashQuery),
        );

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  }, [value]);

  useEffect(() => {
    return () => {
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  useEffect(() => {
    onDeepResearchChange?.(deepResearch);
  }, [deepResearch, onDeepResearchChange]);

  useEffect(() => {
    if (!attachmentOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && composerRef.current?.contains(target)) return;
      setAttachmentOpen(false);
      setMenuView("menu");
      setSiteValue("");
      setLibrarySelected([]);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAttachmentOpen(false);
        setMenuView("menu");
        setSiteValue("");
        setLibrarySelected([]);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [attachmentOpen]);

  const closeAttachments = () => {
    setAttachmentOpen(false);
    setMenuView("menu");
    setSiteValue("");
    setLibrarySelected([]);
    setLibraryAdding(false);
  };

  const addFiles = (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) return;

    const next: ComposerAttachment[] = [];
    for (const file of Array.from(files).slice(0, remaining)) {
      const isImage = file.type.startsWith("image/");
      const url = isImage ? URL.createObjectURL(file) : undefined;
      if (url) urlsRef.current.push(url);
      next.push({
        id: newAttachmentId(),
        name: file.name,
        size: file.size,
        type: file.type,
        kind: isImage ? "image" : "file",
        url,
        file,
      });
    }
    setAttachments((current) => [...current, ...next]);
    closeAttachments();
  };

  const removeAttachment = (id: string) => {
    setAttachments((current) =>
      current.filter((attachment) => {
        if (attachment.id !== id) return true;
        if (attachment.url) {
          URL.revokeObjectURL(attachment.url);
          urlsRef.current = urlsRef.current.filter((url) => url !== attachment.url);
        }
        return false;
      }),
    );
  };

  const openLibrary = () => {
    setLibraryItems(loadAttachmentLibrary());
    setLibrarySelected([]);
    setMenuView("library");
  };

  const toggleLibraryItem = (id: string) => {
    if (libraryAdding) return;
    setLibrarySelected((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    );
  };

  const confirmLibrarySelection = async () => {
    if (libraryAdding || librarySelected.length === 0) return;
    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) return;
    const selected = libraryItems
      .filter((item) => librarySelected.includes(item.id))
      .slice(0, remaining);
    if (selected.length === 0) return;
    setLibraryAdding(true);
    const failed: string[] = [];
    const files: File[] = [];
    for (const item of selected) {
      try {
        const response = await fetch(item.url, { credentials: "same-origin" });
        if (!response.ok) {
          failed.push(item.id);
          continue;
        }
        const blob = await response.blob();
        files.push(
          new File([blob], item.name, {
            type: item.type || blob.type || "application/octet-stream",
          }),
        );
      } catch {
        failed.push(item.id);
      }
    }
    if (files.length > 0) addFiles(files);
    setLibraryAdding(false);
    if (failed.length > 0) {
      setLibraryItems((current) =>
        current.filter((entry) => !failed.includes(entry.id)),
      );
      setLibrarySelected((current) =>
        current.filter((id) => !failed.includes(id)),
      );
    }
  };

  const openProjects = () => {
    setProjects([...loadProjects()].sort((a, b) => b.updatedAt - a.updatedAt));
    setProjectSelection(selectedProject?.id ?? null);
    setMenuView("projects");
  };

  const toggleProjectSelection = (id: string) => {
    setProjectSelection((current) => (current === id ? null : id));
  };

  const confirmProjectSelection = () => {
    const project = projects.find((entry) => entry.id === projectSelection);
    if (!project) return;
    setSelectedProject(project);
    closeAttachments();
  };

  const addSite = () => {
    const site = siteValue
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "");
    if (!site) return;
    setSearchSites((current) =>
      current.includes(site) ? current : [...current, site],
    );
    setSiteValue("");
  };

  const removeSite = (site: string) => {
    setSearchSites((current) => current.filter((entry) => entry !== site));
  };

  function applyCommand(command: string) {
    onChange(`${command} `);
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  }

  async function submit() {
    if (busy || !canSend) return;
    const trimmed = value.trim();
    const routineMatch = /^\/routines?\b([\s\S]*)$/i.exec(trimmed);
    if (routineMatch) {
      const routinePrompt = routineMatch[1].trim();
      if (routinePrompt) {
        window.sessionStorage.setItem("rocko.routineDraft", routinePrompt);
      } else {
        window.sessionStorage.removeItem("rocko.routineDraft");
      }
      onChange("");
      closeAttachments();
      navigate("/build/routines");
      return;
    }
    let prompt = trimmed;
    let computerMode = false;
    const computerMatch = /^\/computer\b([\s\S]*)$/i.exec(trimmed);
    if (computerMatch) {
      prompt = computerMatch[1]?.trim() ?? "";
      if (!prompt) {
        onChange("/computer ");
        window.requestAnimationFrame(() => textareaRef.current?.focus());
        return;
      }
      computerMode = true;
    }
    if (prompt.startsWith("/")) return;
    const notes: string[] = [];
    if (searchSites.length > 0) {
      notes.push(`Prefer sources from: ${searchSites.join(", ")}`);
    }
    const message = notes.length > 0
      ? `${prompt}${prompt ? "\n\n" : ""}${notes.join("\n")}`
      : prompt;
    const files = attachments
      .map((attachment) => attachment.file)
      .filter((file): file is File => Boolean(file));
    const accepted = await onSubmit(message, files, {
      deepResearch,
      ...(computerMode ? { computerMode: true } : {}),
      ...(selectedProject ? { projectId: selectedProject.id } : {}),
    });
    if (accepted === false) return;
    attachments.forEach((attachment) => {
      if (attachment.url) URL.revokeObjectURL(attachment.url);
    });
    urlsRef.current = [];
    setAttachments([]);
    setSearchSites([]);
    setDeepResearch(false);
    closeAttachments();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  return (
    <div className={cn("w-full", className)}>
      {showTools &&
        (attachments.length > 0 ||
          searchSites.length > 0 ||
          selectedProject) && (
        <div className="mb-2 flex flex-wrap items-end gap-2 px-1">
          {selectedProject ? (
            <span className="flex h-8 max-w-[220px] items-center gap-2 rounded-[8px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-hover-fill)] pl-2.5 pr-1.5 text-[12px] text-[var(--rocko-ink-soft)]">
              <HugeiconsIcon
                icon={Folder02Icon}
                size={13}
                strokeWidth={1.8}
                className="shrink-0 text-[var(--rocko-muted)]"
              />
              <span className="min-w-0 flex-1 truncate">
                {selectedProject.name}
              </span>
              <button
                type="button"
                onClick={() => setSelectedProject(null)}
                aria-label={`Remove ${selectedProject.name}`}
                className="grid size-5 shrink-0 place-items-center rounded-[5px] text-[var(--rocko-faint)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_6%,transparent)] hover:text-[var(--rocko-fg)]"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={1.8} />
              </button>
            </span>
          ) : null}
          {attachments.map((attachment) =>
            attachment.kind === "image" && attachment.url ? (
              <div
                key={attachment.id}
                className="group relative size-[64px] shrink-0 overflow-hidden rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)]"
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
                  className="absolute inset-0 grid place-items-center bg-black/40 text-white opacity-100 transition-opacity duration-150 focus-visible:opacity-100 focus-visible:outline-none md:opacity-0 md:group-hover:opacity-100"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={18} strokeWidth={2} />
                </button>
              </div>
            ) : (
              <span
                key={attachment.id}
                className="flex min-w-0 max-w-[210px] items-center gap-2 rounded-[8px] bg-[var(--rocko-fill)] py-1.5 pl-2.5 pr-1.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-medium leading-[1.25] text-[var(--rocko-ink-soft)]">
                    {attachment.name}
                  </span>
                  <span className="mt-0.5 block text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
                    {attachmentTypeLabel(attachment)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => removeAttachment(attachment.id)}
                  aria-label={`Remove ${attachment.name}`}
                  className="grid size-5 shrink-0 place-items-center rounded-[5px] text-[var(--rocko-faint)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_6%,transparent)] hover:text-[var(--rocko-fg)]"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={1.8} />
                </button>
              </span>
            ),
          )}
          {searchSites.map((site) => {
            const meta = siteMeta(site);
            return (
              <span
                key={site}
                className="flex max-w-[220px] items-center gap-2 rounded-[10px] bg-[var(--rocko-hover-fill)] py-1.5 pl-2 pr-1.5"
              >
                <SiteFavicon domain={meta.domain} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                    {meta.name}
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] leading-none text-[var(--rocko-muted)]">
                    {meta.domain}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => removeSite(site)}
                  aria-label={`Remove ${site}`}
                  className="grid size-5 shrink-0 place-items-center rounded-[5px] text-[var(--rocko-faint)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_6%,transparent)] hover:text-[var(--rocko-fg)]"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={1.8} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="relative" ref={composerRef}>
        {commandMatches.length > 0 && (
          <OpenDropdownMenu
            side="top"
            align="left"
            className="max-h-[min(52dvh,420px)] w-full overflow-y-auto overscroll-contain"
          >
            {commandMatches.map((command) => (
              <OpenDropdownItem
                key={command.command}
                onClick={() => applyCommand(command.command)}
              >
                <span className="flex items-center gap-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-medium leading-tight text-[var(--rocko-fg)]">
                      {command.label}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-[var(--rocko-muted)]">
                      {command.description}
                    </span>
                  </span>
                  <kbd className="shrink-0 rounded-[4px] border border-[var(--rocko-line)] bg-[var(--rocko-hover-fill)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--rocko-faint)]">
                    {command.command}
                  </kbd>
                </span>
              </OpenDropdownItem>
            ))}
          </OpenDropdownMenu>
        )}
      <form
        onSubmit={handleSubmit}
        className={cn(
          "relative z-40 flex w-full items-end gap-1.5 border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-1.5",
          "rounded-[var(--rocko-radius-panel)]",
          "shadow-rocko-ambient transition-[border-color] duration-150 ease-spring",
          "focus-within:border-[var(--rocko-line-strong)]",
        )}
      >
        <textarea
          ref={textareaRef}
          value={value}
          rows={1}
          autoFocus={autoFocusOnMount}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && commandMatches.length > 0) {
              event.preventDefault();
              onChange("");
              return;
            }
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={placeholder}
          aria-label="Message"
          enterKeyHint="send"
          autoComplete="off"
          spellCheck
          className="max-h-[200px] min-h-[36px] min-w-0 flex-1 resize-none bg-transparent py-[7px] pl-3 pr-2 text-[16px] leading-[24px] text-[var(--rocko-fg)] outline-none placeholder:text-[var(--rocko-muted)] md:text-[14px] md:leading-[22px]"
        />

        <div className="flex shrink-0 items-center gap-1.5">
          {showTools && (
            <>
              <IconButton
                type="button"
                design="ghost"
                size="md"
                className={cn(
                  COMPOSER_BUTTON_RADIUS,
                  COMPOSER_CONTROL,
                  "transform-gpu text-[var(--rocko-mid)] hover:text-[var(--rocko-fg)] [&>svg]:h-[18px] [&>svg]:w-[18px]",
                  attachmentOpen && "bg-[var(--rocko-soft)]",
                )}
                onClick={() => {
                  if (attachmentOpen) {
                    closeAttachments();
                  } else {
                    setAttachmentOpen(true);
                  }
                }}
                aria-expanded={attachmentOpen}
                aria-label={attachmentOpen ? "Close attachments" : "Add attachment"}
              >
                <Plus
                  strokeWidth={2}
                  className={cn(
                    "origin-center transition-transform duration-300 ease-spring",
                    attachmentOpen && "rotate-45",
                  )}
                />
              </IconButton>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </>
          )}

          {busy ? (
            <IconButton
              type="button"
              design="brand"
              size="md"
              className={cn(COMPOSER_BUTTON_RADIUS, COMPOSER_CONTROL, "transform-gpu")}
              onClick={onStop}
              aria-label="Stop response"
            >
              <Square strokeWidth={2.5} className="fill-current" />
            </IconButton>
          ) : (
            <IconButton
              type="submit"
              design="brand"
              size="md"
              className={cn(
                COMPOSER_BUTTON_RADIUS,
                COMPOSER_CONTROL,
                "transform-gpu overflow-hidden",
              )}
              disabled={!canSend}
              aria-label="Send message"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-0 rounded-[inherit] bg-[var(--rocko-midnight)] transition-transform duration-500 ease-spring motion-reduce:transition-none",
                  deepResearch ? "scale-100" : "scale-0",
                )}
              />
              <ArrowUp strokeWidth={2.5} className="relative z-10" />
            </IconButton>
          )}
        </div>

      </form>

        <AnimatePresence>
          {showTools && attachmentOpen && (
            <OpenDropdownMenu
              side={menuPlacement}
              align="left"
              variant="composer"
              className={cn(
                "overflow-y-auto overscroll-contain",
                menuPlacement === "bottom"
                  ? "max-h-[min(46dvh,420px)]"
                  : "max-h-[min(56dvh,460px)]",
              )}
              style={{
                left: 12,
                right: 12,
                ...(menuPlacement === "top"
                  ? { bottom: "calc(100% - 12px)" }
                  : { top: "calc(100% - 12px)" }),
                zIndex: 30,
              }}
            >
              {menuView === "projects" ? (
                <div className="px-1 pt-1 pb-1">
                  <div className="flex items-center justify-between pb-1.5">
                    <MenuBackButton onClick={() => setMenuView("menu")} />
                    <span className="text-[10.5px] tabular-nums leading-none text-[var(--rocko-faint)]">
                      {projects.length}{" "}
                      {projects.length === 1 ? "project" : "projects"}
                    </span>
                  </div>
                  {projects.length === 0 ? (
                    <div className="mx-0.5 rounded-[10px] bg-[var(--rocko-hover-fill)] px-3 py-3">
                      <span className="grid size-8 place-items-center rounded-[8px] bg-[var(--rocko-surface)] text-[var(--rocko-mid-soft)] shadow-xs">
                        <HugeiconsIcon icon={Folder02Icon} size={15} strokeWidth={1.7} />
                      </span>
                      <p className="mt-2 text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                        No projects yet
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--rocko-muted)]">
                        Create one from the Projects tab to work in it here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {projects.map((project) => {
                        const selected = projectSelection === project.id;
                        return (
                          <button
                            key={project.id}
                            type="button"
                            onClick={() => toggleProjectSelection(project.id)}
                            aria-pressed={selected}
                            className={cn(
                              "group flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors",
                              selected
                                ? "bg-[var(--rocko-soft)]"
                                : "hover:bg-[var(--rocko-soft)]",
                            )}
                          >
                            <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-[var(--rocko-hover-fill)] text-[var(--rocko-mid-soft)]">
                              <HugeiconsIcon
                                icon={Folder02Icon}
                                size={14}
                                strokeWidth={1.7}
                              />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                                {project.name}
                              </span>
                              <span className="mt-0.5 block truncate text-[10.5px] leading-none text-[var(--rocko-faint)]">
                                {project.files.length}{" "}
                                {project.files.length === 1 ? "file" : "files"} ·{" "}
                                {project.visibility === "public"
                                  ? "Public"
                                  : "Private"}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "grid size-7 shrink-0 place-items-center rounded-[7px] transition-colors",
                                selected
                                  ? "bg-[var(--rocko-fg)] text-[var(--rocko-bg)]"
                                  : "bg-[var(--rocko-hover-fill)] text-[var(--rocko-mid-soft)]",
                              )}
                            >
                              <HugeiconsIcon
                                icon={selected ? Tick02Icon : Add01Icon}
                                size={13}
                                strokeWidth={2}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {projectSelection ? (
                    <button
                      type="button"
                      onClick={confirmProjectSelection}
                      className="mt-2 flex h-8 w-full items-center justify-center rounded-[8px] bg-[var(--rocko-fg)] text-[12px] font-medium text-[var(--rocko-bg)] transition-opacity hover:opacity-90"
                    >
                      Use Project
                    </button>
                  ) : null}
                </div>
              ) : menuView === "library" ? (
                <div className="px-1 pt-1 pb-1">
                  <div className="flex items-center justify-between pb-1.5">
                    <MenuBackButton onClick={() => setMenuView("menu")} />
                    <span className="text-[10.5px] tabular-nums leading-none text-[var(--rocko-faint)]">
                      {libraryItems.length}{" "}
                      {libraryItems.length === 1 ? "item" : "items"}
                    </span>
                  </div>
                  {libraryItems.length === 0 ? (
                    <div className="mx-0.5 rounded-[10px] bg-[var(--rocko-hover-fill)] px-3 py-3">
                      <span className="grid size-8 place-items-center rounded-[8px] bg-[var(--rocko-surface)] text-[var(--rocko-mid-soft)] shadow-xs">
                        <HugeiconsIcon icon={LibraryIcon} size={15} strokeWidth={1.7} />
                      </span>
                      <p className="mt-2 text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                        Your library is empty
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--rocko-muted)]">
                        Files you send in chat will show up here for quick reuse.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {libraryItems.map((item) => {
                        const selected = librarySelected.includes(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={libraryAdding}
                            onClick={() => toggleLibraryItem(item.id)}
                            aria-pressed={selected}
                            className={cn(
                              "group flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors disabled:opacity-50",
                              selected
                                ? "bg-[var(--rocko-soft)]"
                                : "hover:bg-[var(--rocko-soft)]",
                            )}
                          >
                            {item.kind === "image" ? (
                              <span className="size-8 shrink-0 overflow-hidden rounded-[6px] border border-[var(--rocko-line)] bg-[var(--rocko-surface)]">
                                <img
                                  src={item.url}
                                  alt=""
                                  className="size-full object-cover"
                                />
                              </span>
                            ) : (
                              <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-[var(--rocko-hover-fill)] text-[var(--rocko-mid-soft)]">
                                <HugeiconsIcon icon={File02Icon} size={14} strokeWidth={1.7} />
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                                {item.name}
                              </span>
                              <span className="mt-0.5 block text-[10.5px] leading-none text-[var(--rocko-faint)]">
                                {attachmentExtension(item.name)} ·{" "}
                                {formatAttachmentSize(item.size)}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "grid size-7 shrink-0 place-items-center rounded-[7px] transition-colors",
                                selected
                                  ? "bg-[var(--rocko-fg)] text-[var(--rocko-bg)]"
                                  : "bg-[var(--rocko-hover-fill)] text-[var(--rocko-mid-soft)]",
                              )}
                            >
                              <HugeiconsIcon
                                icon={selected ? Tick02Icon : Add01Icon}
                                size={13}
                                strokeWidth={2}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {librarySelected.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void confirmLibrarySelection()}
                      disabled={libraryAdding}
                      className="mt-2 flex h-8 w-full items-center justify-center rounded-[8px] bg-[var(--rocko-fg)] text-[12px] font-medium text-[var(--rocko-bg)] transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {libraryAdding ? "Adding…" : "Confirm"}
                    </button>
                  ) : null}
                </div>
              ) : menuView === "sites" ? (
                <div className="px-1 pt-1 pb-1">
                  <div className="flex items-center justify-between pb-1.5">
                    <MenuBackButton onClick={() => setMenuView("menu")} />
                    <span className="text-[10.5px] tabular-nums leading-none text-[var(--rocko-faint)]">
                      {searchSites.length}{" "}
                      {searchSites.length === 1 ? "site" : "sites"}
                    </span>
                  </div>
                  <form
                    className="px-0.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      addSite();
                    }}
                  >
                    <div className="flex h-9 items-center gap-2 rounded-[9px] bg-[var(--rocko-hover-fill)] pl-3 pr-1 transition-colors focus-within:bg-[var(--rocko-soft)]">
                      <HugeiconsIcon
                        icon={Globe02Icon}
                        size={14}
                        strokeWidth={1.8}
                        className="shrink-0 text-[var(--rocko-muted)]"
                      />
                      <input
                        value={siteValue}
                        onChange={(event) => setSiteValue(event.target.value)}
                        placeholder="example.com"
                        autoFocus
                        aria-label="Site to search"
                        className="min-w-0 flex-1 bg-transparent p-0 text-[12.5px] leading-none text-[var(--rocko-fg)] outline-none placeholder:text-[var(--rocko-muted)]"
                      />
                      <button
                        type="submit"
                        disabled={!siteValue.trim()}
                        aria-label="Add site"
                        className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-[var(--rocko-fg)] text-[var(--rocko-bg)] transition-opacity hover:opacity-90 disabled:opacity-30"
                      >
                        <Plus className="size-3.5" strokeWidth={2.4} />
                      </button>
                    </div>
                    <p className="mt-1.5 px-0.5 text-[10.5px] leading-relaxed text-[var(--rocko-faint)]">
                      Rocko will prefer sources from these sites.
                    </p>
                    {searchSites.length === 0 ? (
                      <p className="mt-0.5 px-0.5 text-[10.5px] font-medium leading-relaxed text-[var(--rocko-mid)]">
                        No Added Sites.
                      </p>
                    ) : null}
                  </form>
                  {searchSites.length > 0 ? (
                    <div className="mt-2 space-y-1 px-0.5">
                      {searchSites.map((site) => {
                        const meta = siteMeta(site);
                        return (
                          <div
                            key={site}
                            className="group/site flex items-center gap-2.5 rounded-[9px] bg-[var(--rocko-hover-fill)] px-2.5 py-2"
                          >
                            <SiteFavicon domain={meta.domain} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                                {meta.name}
                              </p>
                              <p className="mt-0.5 truncate text-[10.5px] leading-none text-[var(--rocko-muted)]">
                                {meta.domain}
                              </p>
                            </div>
                            <button
                              type="button"
                              aria-label={`Remove ${site}`}
                              onClick={() => removeSite(site)}
                              className="grid size-7 shrink-0 place-items-center rounded-[7px] text-[var(--rocko-faint)] transition-colors hover:bg-[var(--rocko-line)] hover:text-[var(--rocko-fg)] md:opacity-0 md:group-hover/site:opacity-100 md:group-focus-within/site:opacity-100"
                            >
                              <HugeiconsIcon
                                icon={Cancel01Icon}
                                size={12}
                                strokeWidth={2}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : (
                <>
                  <OpenDropdownItem
                    variant="composer"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <span className="flex items-center gap-2.5">
                      <HugeiconsIcon icon={ImageAdd01Icon} size={15} strokeWidth={1.8} />
                      Add Photos and Files
                    </span>
                  </OpenDropdownItem>
                  <OpenDropdownItem variant="composer" onClick={openLibrary}>
                    <span className="flex items-center gap-2.5">
                      <HugeiconsIcon icon={LibraryIcon} size={15} strokeWidth={1.8} />
                      Add from Library
                    </span>
                  </OpenDropdownItem>
                  <OpenDropdownItem
                    variant="composer"
                    selected={deepResearch}
                    onClick={() => {
                      const next = !deepResearch;
                      setDeepResearch(next);
                      if (next) closeAttachments();
                    }}
                  >
                    <span className="flex items-center gap-2.5">
                      <HugeiconsIcon icon={TelescopeIcon} size={15} strokeWidth={1.8} />
                      Deep Research
                    </span>
                  </OpenDropdownItem>
                  <div className="my-1 h-px bg-[var(--rocko-border)]" />
                  <OpenDropdownItem variant="composer" onClick={openProjects}>
                    <span className="flex items-center gap-2.5">
                      <HugeiconsIcon icon={Folder02Icon} size={15} strokeWidth={1.8} />
                      Work In Project
                    </span>
                  </OpenDropdownItem>
                  <OpenDropdownItem
                    variant="composer"
                    onClick={() => setMenuView("sites")}
                  >
                    <span className="flex items-center gap-2.5">
                      <HugeiconsIcon icon={Globe02Icon} size={15} strokeWidth={1.8} />
                      Add sites to search
                    </span>
                  </OpenDropdownItem>
                </>
              )}
            </OpenDropdownMenu>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
