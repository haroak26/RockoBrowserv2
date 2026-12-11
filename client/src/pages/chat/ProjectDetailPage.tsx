import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { AnimatePresence } from "framer-motion";
import { ArrowUp, Plus } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  CloudUploadIcon,
  Image01Icon,
  PencilEdit02Icon,
  Upload01Icon,
} from "@hugeicons/core-free-icons";
import { IconButton } from "@/components/button";
import {
  COMPOSER_CONTROL,
  Card,
  ComposerBox,
  PageShell,
  RADIUS_CONTROL,
  SectionHeading,
} from "@/components/rocko";
import {
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { cn } from "@/lib/utils";
import { chatPreview, loadChats } from "./chat-data";
import {
  MAX_CONTEXT_FILES,
  MAX_CONTEXT_FILE_BYTES,
  MAX_CONTEXT_FILE_LABEL,
  formatContextFileSize,
  readContextFile,
} from "./context-files";
import {
  loadProjects,
  saveProjects,
  type Project,
  type ProjectContextFile,
} from "./project-data";

function formatUpdated(value: number): string {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

const DESCRIPTION_COLLAPSED_HEIGHT = 43;

const IMAGE_EXTENSIONS = new Set([
  "PNG",
  "JPG",
  "JPEG",
  "GIF",
  "WEBP",
  "SVG",
  "AVIF",
  "BMP",
  "HEIC",
  "HEIF",
]);

const ARCHIVE_EXTENSIONS = new Set([
  "ZIP",
  "RAR",
  "7Z",
  "TAR",
  "GZ",
  "TGZ",
  "BZ2",
  "XZ",
  "ZST",
]);

const CODE_EXTENSIONS = new Set([
  "JS",
  "JSX",
  "TS",
  "TSX",
  "PY",
  "RB",
  "GO",
  "RS",
  "JAVA",
  "C",
  "CC",
  "CPP",
  "H",
  "HPP",
  "CSS",
  "SCSS",
  "HTML",
  "SQL",
  "SH",
  "JSON",
  "YAML",
  "YML",
  "TOML",
  "INI",
  "CONF",
]);

const EXTENSION_TONES: Record<string, string> = {
  PDF: "text-[var(--rocko-danger-text)]",
  DOC: "text-[var(--rocko-info-text)]",
  DOCX: "text-[var(--rocko-info-text)]",
  RTF: "text-[var(--rocko-info-text)]",
  PAGES: "text-[var(--rocko-info-text)]",
  MD: "text-[var(--rocko-fg)]",
  MARKDOWN: "text-[var(--rocko-fg)]",
  TXT: "text-[var(--rocko-fg)]",
  XLS: "text-[var(--rocko-success-text)]",
  XLSX: "text-[var(--rocko-success-text)]",
  CSV: "text-[var(--rocko-success-text)]",
  TSV: "text-[var(--rocko-success-text)]",
  PPT: "text-[var(--rocko-warning-text)]",
  PPTX: "text-[var(--rocko-warning-text)]",
  KEY: "text-[var(--rocko-warning-text)]",
  ODP: "text-[var(--rocko-warning-text)]",
  SVG: "text-[var(--rocko-warning-text)]",
  PNG: "text-[var(--rocko-info-text)]",
  JPG: "text-[var(--rocko-info-text)]",
  JPEG: "text-[var(--rocko-info-text)]",
  GIF: "text-[var(--rocko-info-text)]",
  WEBP: "text-[var(--rocko-info-text)]",
  AVIF: "text-[var(--rocko-info-text)]",
  ZIP: "text-[var(--rocko-warning-text)]",
  RAR: "text-[var(--rocko-warning-text)]",
  "7Z": "text-[var(--rocko-warning-text)]",
  TAR: "text-[var(--rocko-warning-text)]",
  GZ: "text-[var(--rocko-warning-text)]",
  TGZ: "text-[var(--rocko-warning-text)]",
  BZ2: "text-[var(--rocko-warning-text)]",
  XZ: "text-[var(--rocko-warning-text)]",
  ZST: "text-[var(--rocko-warning-text)]",
};

function fileExtension(file: ProjectContextFile): string {
  const name = file.name.trim();
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    return name.slice(dot + 1).trim().slice(0, 4).toUpperCase();
  }
  if (file.type === "application/pdf") return "PDF";
  if (file.type.startsWith("image/")) {
    const mime = file.type.split("/").pop()?.trim();
    return (mime || "IMG").slice(0, 4).toUpperCase();
  }
  if (file.type.startsWith("text/")) return "TXT";
  return "FILE";
}

function fileExtensionTone(extension: string): string {
  if (CODE_EXTENSIONS.has(extension)) return "text-[var(--rocko-mid)]";
  return EXTENSION_TONES[extension] ?? "text-[var(--rocko-muted)]";
}

function isImageFile(file: ProjectContextFile): boolean {
  return (
    file.type.startsWith("image/") ||
    IMAGE_EXTENSIONS.has(fileExtension(file))
  );
}

function isArchiveFile(extension: string): boolean {
  return ARCHIVE_EXTENSIONS.has(extension);
}

export function ProjectDetailPage({ projectId }: { projectId: string }) {
  const [, navigate] = useLocation();
  const initial = useMemo(
    () => loadProjects().find((item) => item.id === projectId) ?? null,
    [projectId],
  );
  const [project, setProject] = useState<Project | null>(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [prompt, setPrompt] = useState("");
  const [composerMenuOpen, setComposerMenuOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState<"name" | "description" | null>(null);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [descriptionOverflows, setDescriptionOverflows] = useState(false);
  const [descriptionHeight, setDescriptionHeight] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!initial) return;
    setProject(initial);
    setName(initial.name);
    setDescription(initial.description);
    setPrompt("");
    setSaved(false);
    setEditing(null);
    setDescriptionExpanded(false);
    setError(null);
  }, [initial]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  useLayoutEffect(() => {
    if (!project || editing === "description") return;
    const element = descriptionRef.current;
    if (!element) return;
    const measure = () => {
      setDescriptionHeight(element.scrollHeight);
      if (!descriptionExpanded) {
        setDescriptionOverflows(
          element.scrollHeight > DESCRIPTION_COLLAPSED_HEIGHT + 1,
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [project, editing, descriptionExpanded]);

  const recentChats = useMemo(() => {
    if (!project?.id) return [];
    return loadChats()
      .filter((chat) => chat.projectId === project.id)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5);
  }, [project?.id]);

  if (!project) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
        <p className="text-[13px] text-[var(--rocko-muted)]">
          This project could not be found.
        </p>
      </div>
    );
  }

  const persist = (next: Project) => {
    saveProjects(loadProjects().map((item) => (item.id === next.id ? next : item)));
    setProject(next);
    setSaved(true);
    window.dispatchEvent(new CustomEvent("rocko:projects-updated"));
  };

  const withCurrentFields = (overrides: Partial<Project> = {}): Project => ({
    ...project,
    name: name.trim() || project.name,
    description: description.trim(),
    updatedAt: Date.now(),
    ...overrides,
  });

  const commit = () => persist(withCurrentFields());

  const beginEdit = (field: "name" | "description") => {
    if (field === "name") setName(project.name);
    else setDescription(project.description);
    setEditing(field);
  };

  const cancelEdit = (field: "name" | "description") => {
    if (field === "name") setName(project.name);
    else setDescription(project.description);
    setEditing(null);
  };

  const finishEdit = () => {
    setEditing(null);
    commit();
  };

  const toggleVisibility = () => {
    persist({
      ...withCurrentFields(),
      visibility: project.visibility === "public" ? "private" : "public",
    });
  };

  const addFiles = async (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const remaining = Math.max(0, MAX_CONTEXT_FILES - project.files.length);
    if (remaining === 0) {
      setError(`You can add up to ${MAX_CONTEXT_FILES} files per project.`);
      return;
    }
    const accepted: File[] = [];
    for (const file of Array.from(incoming)) {
      if (accepted.length >= remaining) break;
      if (file.size > MAX_CONTEXT_FILE_BYTES) {
        setError(`${file.name} is larger than ${MAX_CONTEXT_FILE_LABEL}.`);
        continue;
      }
      accepted.push(file);
    }
    if (accepted.length === 0) return;
    const entries = await Promise.all(accepted.map(readContextFile));
    persist(
      withCurrentFields({
        files: [
          ...project.files,
          ...entries.filter((entry): entry is ProjectContextFile => Boolean(entry)),
        ],
      }),
    );
    setError(null);
  };

  const removeFile = (fileId: string) => {
    persist(
      withCurrentFields({ files: project.files.filter((file) => file.id !== fileId) }),
    );
  };

  const startProjectChat = () => {
    const text = prompt.trim();
    if (!text) return;
    navigate(
      `/build/new?project=${encodeURIComponent(project.id)}&prompt=${encodeURIComponent(text)}`,
    );
  };

  const isPublic = project.visibility === "public";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="wide" className="max-w-[980px] px-5 pb-20 pt-8 md:px-8">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-14">
          <div className="min-w-0">
            <header>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {editing === "name" ? (
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      onBlur={finishEdit}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          event.currentTarget.blur();
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          cancelEdit("name");
                        }
                      }}
                      autoFocus
                      maxLength={80}
                      aria-label="Project name"
                      placeholder="Untitled project"
                      className="w-full bg-transparent p-0 font-sans text-[20px] font-semibold leading-[1.3] tracking-[-0.015em] text-[var(--rocko-fg)] outline-none placeholder:text-[var(--rocko-faint)] md:text-[22px]"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => beginEdit("name")}
                      title="Click to rename"
                      className="group/name flex max-w-full cursor-text items-start gap-2 text-left"
                    >
                      <span className="line-clamp-2 text-balance font-sans text-[20px] font-semibold leading-[1.3] tracking-[-0.015em] text-[var(--rocko-fg)] md:text-[22px]">
                        {project.name}
                      </span>
                      <span className="mt-1.5 shrink-0 text-[var(--rocko-faint)] opacity-0 transition-opacity duration-150 group-hover/name:opacity-100 group-focus-visible/name:opacity-100">
                        <HugeiconsIcon
                          icon={PencilEdit02Icon}
                          size={13}
                          strokeWidth={1.7}
                        />
                      </span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={toggleVisibility}
                  aria-label={isPublic ? "Make project private" : "Make project public"}
                  title={isPublic ? "Make project private" : "Make project public"}
                  className="inline-flex shrink-0 items-center rounded-[6px] bg-[var(--rocko-hover-fill)] px-1.5 py-1.5 text-[11px] font-medium leading-none text-[var(--rocko-mid-soft)] transition-colors hover:bg-[var(--rocko-soft)] hover:text-[var(--rocko-ink-soft)]"
                >
                  {isPublic ? "Public" : "Private"}
                </button>
              </div>

              <div className="mt-1.5 min-h-[61px]">
                {editing === "description" ? (
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    onBlur={finishEdit}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        cancelEdit("description");
                      } else if (
                        (event.metaKey || event.ctrlKey) &&
                        event.key === "Enter"
                      ) {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                    autoFocus
                    rows={2}
                    maxLength={400}
                    aria-label="Project goal"
                    placeholder="What do you want to achieve in this project?"
                    className="w-full resize-none bg-transparent p-0 text-[13px] leading-[1.65] text-[var(--rocko-mid)] outline-none placeholder:text-[var(--rocko-faint)]"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => beginEdit("description")}
                    title="Click to edit project goal"
                    className="block w-full cursor-text text-left"
                  >
                    <span
                      ref={descriptionRef}
                      style={{
                        maxHeight: descriptionExpanded
                          ? descriptionHeight > 0
                            ? `${descriptionHeight}px`
                            : undefined
                          : `${DESCRIPTION_COLLAPSED_HEIGHT}px`,
                      }}
                      className={cn(
                        "block overflow-hidden whitespace-pre-line text-[13px] leading-[1.65] text-[var(--rocko-mid)] transition-[max-height] duration-300 ease-spring motion-reduce:transition-none",
                        !project.description && "text-[var(--rocko-faint)]",
                      )}
                    >
                      {project.description ||
                        "What do you want to achieve in this project?"}
                    </span>
                  </button>
                )}

                <div className="mt-1 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setDescriptionExpanded((expanded) => !expanded)}
                    disabled={!descriptionOverflows || editing === "description"}
                    tabIndex={
                      descriptionOverflows && editing !== "description"
                        ? undefined
                        : -1
                    }
                    aria-hidden={
                      !descriptionOverflows || editing === "description"
                        ? true
                        : undefined
                    }
                    className={cn(
                      "text-[11.5px] font-medium text-[var(--rocko-mid)] transition-colors hover:text-[var(--rocko-fg)]",
                      (!descriptionOverflows || editing === "description") &&
                        "pointer-events-none invisible",
                    )}
                  >
                    {descriptionExpanded ? "Show less" : "Show more"}
                  </button>
                  <span className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--rocko-faint)]">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 rounded-full bg-[var(--rocko-success)] transition-opacity duration-150",
                        saved ? "opacity-100" : "opacity-0",
                      )}
                    />
                    Updated {formatUpdated(project.updatedAt)}
                    <span className="sr-only" aria-live="polite">
                      {saved ? "Saved" : ""}
                    </span>
                  </span>
                </div>
              </div>
            </header>

            <section className="mt-12">
              <div className="relative">
                <ComposerBox
                  value={prompt}
                  onChange={setPrompt}
                  onSubmit={startProjectChat}
                  placeholder="Ask Rocko to work on this project…"
                  minHeight={96}
                  actions={
                    <>
                      <IconButton
                        type="button"
                        design="ghost"
                        size="md"
                        className={cn(
                          RADIUS_CONTROL,
                          COMPOSER_CONTROL,
                          "text-[var(--rocko-mid)] hover:text-[var(--rocko-fg)]",
                          composerMenuOpen && "bg-[var(--rocko-fill)]",
                        )}
                        aria-expanded={composerMenuOpen}
                        aria-label={composerMenuOpen ? "Close options" : "Add context"}
                        onClick={() => setComposerMenuOpen((open) => !open)}
                      >
                        <Plus
                          strokeWidth={2}
                          className={cn(
                            "origin-center transition-transform duration-300 ease-spring",
                            composerMenuOpen && "rotate-45",
                          )}
                        />
                      </IconButton>
                      <IconButton
                        type="button"
                        design="brand"
                        size="md"
                        className={cn(RADIUS_CONTROL, COMPOSER_CONTROL)}
                        disabled={!prompt.trim()}
                        aria-label="Start project chat"
                        onClick={startProjectChat}
                      >
                        <ArrowUp strokeWidth={2.5} />
                      </IconButton>
                    </>
                  }
                />
                {composerMenuOpen ? (
                  <OpenDropdownBackdrop onClick={() => setComposerMenuOpen(false)} />
                ) : null}
                <AnimatePresence>
                  {composerMenuOpen ? (
                    <OpenDropdownMenu
                      side="top"
                      align="left"
                      variant="composer"
                      className="left-1.5 right-1.5 min-w-0"
                      style={{ bottom: "calc(100% - 8px)" }}
                    >
                      <OpenDropdownItem
                        variant="composer"
                        onClick={() => {
                          setComposerMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                      >
                        <span className="flex items-center gap-2.5">
                          <HugeiconsIcon icon={Upload01Icon} size={15} strokeWidth={1.8} />
                          Add context to this project
                        </span>
                      </OpenDropdownItem>
                    </OpenDropdownMenu>
                  ) : null}
                </AnimatePresence>
              </div>
            </section>

            <section className="mt-10 border-t border-[var(--rocko-line)] pt-8">
              <SectionHeading
                title="Recent"
                align="center"
                action={
                  recentChats.length > 0 ? (
                    <span className="inline-flex items-center rounded-[6px] bg-[var(--rocko-hover-fill)] px-1.5 py-1.5 text-[11px] font-medium leading-none text-[var(--rocko-mid-soft)]">
                      {recentChats.length}
                    </span>
                  ) : undefined
                }
              />
              {recentChats.length === 0 ? (
                <div className="mt-3 rounded-[10px] bg-[var(--rocko-hover-fill)] px-3.5 py-3">
                  <p className="text-[12.5px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                    No recent chats
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                    Start a conversation with the prompt above and it will show up here.
                  </p>
                </div>
              ) : (
                <Card className="mt-3">
                  <ul className="divide-y divide-[var(--rocko-line)]">
                    {recentChats.map((chat) => (
                      <li key={chat.id}>
                        <button
                          type="button"
                          onClick={() => navigate(`/build/${encodeURIComponent(chat.id)}`)}
                          className="group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
                              {chat.title}
                            </span>
                            <span className="mt-1 block truncate text-[11.5px] leading-tight text-[var(--rocko-muted)]">
                              {chatPreview(chat)}
                            </span>
                          </span>
                          <span className="shrink-0 text-[10.5px] tabular-nums leading-none text-[var(--rocko-faint)]">
                            {formatUpdated(chat.updatedAt)}
                          </span>
                          <HugeiconsIcon
                            icon={ArrowUpRight01Icon}
                            size={13}
                            strokeWidth={1.8}
                            className="shrink-0 text-[var(--rocko-ghost)] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </section>
          </div>

          <aside className="min-w-0 lg:sticky lg:top-8">
            <SectionHeading
              title="Add Context"
              align="center"
              action={
                <span className="inline-flex items-center rounded-[6px] bg-[var(--rocko-hover-fill)] px-1.5 py-1.5 text-[11px] font-medium leading-none text-[var(--rocko-mid-soft)] transition-colors hover:bg-[var(--rocko-soft)] hover:text-[var(--rocko-ink-soft)]">
                  {project.files.length}{" "}
                  {project.files.length === 1 ? "source" : "sources"}
                </span>
              }
            />
            <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Files and notes Rocko can reference anywhere in this project.
            </p>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void addFiles(event.dataTransfer.files);
              }}
              aria-label="Add context files"
              className={cn(
                "group mt-4 flex w-full cursor-pointer flex-col items-start rounded-[12px] px-4 py-4 text-left transition-colors duration-150",
                dragging
                  ? "bg-[var(--rocko-soft)]"
                  : "bg-[var(--rocko-hover-fill)] hover:bg-[var(--rocko-soft)]",
              )}
            >
              <HugeiconsIcon
                icon={CloudUploadIcon}
                size={18}
                strokeWidth={1.7}
                className="text-[var(--rocko-mid-soft)] transition-colors group-hover:text-[var(--rocko-fg)]"
              />
              <span className="mt-2.5 block text-[12.5px] font-medium leading-snug text-[var(--rocko-ink-soft)]">
                Drop files to add context
              </span>
              <span className="mt-1 block text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                PDFs, documents, images, notes or code. Up to {MAX_CONTEXT_FILES} files,{" "}
                {MAX_CONTEXT_FILE_LABEL} each.
              </span>
              <span className="mt-2.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--rocko-mid)] transition-colors group-hover:text-[var(--rocko-fg)]">
                Browse files
                <HugeiconsIcon icon={ArrowRight01Icon} size={11} strokeWidth={2} />
              </span>
            </button>

            {error ? (
              <p className="mt-2 rounded-[8px] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
                {error}
              </p>
            ) : null}

            <div className="mt-6 flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--rocko-ink-soft)]">
                Library
              </span>
              <span className="text-[10.5px] tabular-nums leading-none text-[var(--rocko-faint)]">
                {project.files.length} of {MAX_CONTEXT_FILES}
              </span>
            </div>

            {project.files.length === 0 ? (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                No context yet. Add a brief, a spec or reference docs so Rocko starts
                with the full picture.
              </p>
            ) : (
              <ul className="mt-3 grid grid-cols-2 gap-2.5">
                {project.files.map((file) => {
                  const extension = fileExtension(file);
                  const extensionTone = fileExtensionTone(extension);
                  const imageFile = isImageFile(file);
                  return (
                    <li key={file.id} className="group/file min-w-0">
                      <div className="relative aspect-square overflow-hidden rounded-[8px] bg-[var(--rocko-hover-fill)]">
                        {imageFile ? (
                          file.preview ? (
                            <img
                              src={file.preview}
                              alt=""
                              className="absolute inset-0 size-full object-cover"
                            />
                          ) : (
                            <span className="grid size-full place-items-center pb-10 text-[var(--rocko-muted)]">
                              <HugeiconsIcon
                                icon={Image01Icon}
                                size={24}
                                strokeWidth={1.6}
                              />
                            </span>
                          )
                        ) : (
                          <>
                            <span
                              className={cn(
                                "absolute left-2.5 top-2.5 z-10 text-[9.5px] font-semibold uppercase leading-none tracking-[0.04em]",
                                extensionTone,
                              )}
                            >
                              {extension}
                            </span>
                            {isArchiveFile(extension) ? (
                              <span
                                aria-hidden="true"
                                className="absolute left-2.5 right-2.5 top-[27px] z-10 flex items-center gap-2"
                              >
                                {[0, 1, 2, 3].map((index) => (
                                  <span
                                    key={index}
                                    className="h-[1.5px] flex-1 rounded-full bg-[var(--rocko-line-strong)]"
                                  />
                                ))}
                              </span>
                            ) : null}
                          </>
                        )}
                        <div
                          className={cn(
                            "absolute inset-x-0 bottom-0 z-10 px-2.5 pb-2 pt-10",
                            imageFile
                              ? "bg-gradient-to-t from-[var(--rocko-hover-fill)] via-[color-mix(in_srgb,var(--rocko-hover-fill)_92%,transparent)] to-transparent"
                              : "bg-[var(--rocko-hover-fill)]",
                          )}
                        >
                          <p
                            className="line-clamp-2 text-[11px] font-medium leading-tight text-[var(--rocko-ink-soft)]"
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <div className="mt-1 flex items-center gap-1.5 text-[10px] leading-none text-[var(--rocko-faint)]">
                            <span className="tabular-nums">
                              {formatUpdated(file.addedAt ?? project.updatedAt)}
                            </span>
                            <span
                              aria-hidden="true"
                              className="h-2.5 w-px shrink-0 bg-[var(--rocko-line-strong)]"
                            />
                            <span className="tabular-nums">
                              {formatContextFileSize(file.size)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFile(file.id)}
                          aria-label={`Remove ${file.name}`}
                          className="pointer-events-none absolute inset-0 z-20 hidden place-items-center bg-transparent text-[var(--rocko-danger)] opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover/file:pointer-events-auto group-hover/file:opacity-100 group-focus-within/file:pointer-events-auto group-focus-within/file:opacity-100 md:grid"
                        >
                          <HugeiconsIcon icon={Cancel01Icon} size={20} strokeWidth={2.2} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFile(file.id)}
                          aria-label={`Remove ${file.name}`}
                          className="absolute right-2 top-2 z-30 grid size-6 place-items-center text-[var(--rocko-danger)] drop-shadow-sm md:hidden"
                        >
                          <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2.2} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => {
                void addFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </aside>
        </div>
      </PageShell>
    </div>
  );
}
