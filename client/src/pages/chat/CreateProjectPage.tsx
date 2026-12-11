import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { useLocation } from "wouter";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  File02Icon,
  Upload01Icon,
} from "@hugeicons/core-free-icons";
import { Button, IconButton } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { TextInput, Textarea } from "@/components/text-input";
import { FIELD_LABEL } from "@/components/rocko";
import {
  loadProjects,
  newProjectId,
  saveProjects,
} from "./project-data";
import {
  MAX_CONTEXT_FILES,
  MAX_CONTEXT_FILE_BYTES,
  MAX_CONTEXT_FILE_LABEL,
  formatContextFileSize,
  readContextFile,
  type ContextFile,
} from "./context-files";

export function CreateProjectPage() {
  const [, navigate] = useLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<ContextFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addFiles = async (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const remaining = Math.max(0, MAX_CONTEXT_FILES - files.length);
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
    setFiles((current) => [
      ...current,
      ...entries.filter((entry): entry is ContextFile => Boolean(entry)),
    ]);
    setError(null);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void addFiles(event.dataTransfer.files);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Give your project a name.");
      return;
    }
    const now = Date.now();
    saveProjects([
      {
        id: newProjectId(),
        name: trimmedName,
        description: description.trim(),
        files,
        visibility: "private",
        createdAt: now,
        updatedAt: now,
      },
      ...loadProjects(),
    ]);
    navigate("/build/projects");
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        onSubmit={submit}
        className="mx-auto w-full max-w-[680px] px-4 pb-16 pt-6 md:px-6"
      >
        <div className="space-y-5">
          <label className="block">
            <span className={FIELD_LABEL}>
              Project name
            </span>
            <TextInput
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Q4 launch"
              autoFocus
            />
          </label>

          <label className="block">
            <span className={FIELD_LABEL}>
              Project goal
            </span>
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What do you want to achieve in this project?"
              className="min-h-[72px]"
            />
          </label>

          <div>
            <span className={FIELD_LABEL}>
              Context files
            </span>
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={
                dragging
                  ? "rounded-[10px] border border-dashed border-[var(--rocko-faint)] bg-[var(--rocko-fill)] px-4 py-6 text-center transition-colors"
                  : "rounded-[10px] border border-dashed border-[var(--rocko-line-strong)] bg-[var(--rocko-hover-fill)] px-4 py-6 text-center transition-colors"
              }
            >
              <span className="mx-auto grid size-8 place-items-center rounded-[8px] bg-[var(--rocko-surface)] text-[var(--rocko-mid-soft)] shadow-xs">
                <HugeiconsIcon icon={Upload01Icon} size={15} strokeWidth={1.8} />
              </span>
              <p className="mt-2.5 text-[12.5px] text-[var(--rocko-mid-soft)]">
                Drop files here or{" "}
                <TextButton onClick={() => fileInputRef.current?.click()}>
                  browse
                </TextButton>
              </p>
              <p className="mt-1 text-[11px] text-[var(--rocko-faint)]">
                Documents, images, notes or code · up to {MAX_CONTEXT_FILES} files,{" "}
                {MAX_CONTEXT_FILE_LABEL} each
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.html,.css,.scss,.js,.jsx,.ts,.tsx,.py,.rb,.go,.rs,.java,.c,.cc,.cpp,.h,.hpp,.sql,.xml,.toml,.ini,.conf,.log,.sh,.pdf,.doc,.docx,.ppt,.pptx,.key,.odp,.xls,.xlsx"
                className="hidden"
                onChange={(event) => {
                  void addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </div>

            {files.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {files.map((file) => (
                  <li
                    key={file.id}
                    className="flex items-center gap-2.5 rounded-[8px] border border-[var(--rocko-line)] px-2.5 py-2"
                  >
                    <HugeiconsIcon
                      icon={File02Icon}
                      size={14}
                      strokeWidth={1.8}
                      className="shrink-0 text-[var(--rocko-muted)]"
                    />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--rocko-ink-soft)]">
                      {file.name}
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--rocko-faint)]">
                      {formatContextFileSize(file.size)}
                    </span>
                    <IconButton
                      type="button"
                      design="ghost"
                      size="xs"
                      onClick={() =>
                        setFiles((current) => current.filter((item) => item.id !== file.id))
                      }
                      aria-label={`Remove ${file.name}`}
                    >
                      <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={1.8} />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {error && (
          <p className="mt-4 rounded-[8px] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[12px] text-[var(--rocko-danger-text)]">
            {error}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end gap-2">
          <Button type="button" design="ghost" onClick={() => navigate("/build/projects")}>
            Cancel
          </Button>
          <Button type="submit">Create project</Button>
        </div>
      </form>
    </div>
  );
}
