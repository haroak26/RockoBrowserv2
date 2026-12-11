import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Add01Icon,
  Cancel01Icon,
  File02Icon,
} from "@hugeicons/core-free-icons";
import { Button, IconButton } from "@/components/button";
import { TextInput, Textarea } from "@/components/text-input";
import { PageShell, SectionHeading } from "@/components/rocko";
import {
  MAX_CONTEXT_FILES,
  MAX_CONTEXT_FILE_BYTES,
  MAX_CONTEXT_FILE_LABEL,
  contextFileType,
  formatContextFileSize,
  readContextFile,
  type ContextFile,
} from "./context-files";
import {
  createCustomSkill,
  CUSTOM_SKILL_LIMITS,
  loadCustomSkills,
  saveCustomSkills,
  saveServerSkills,
} from "./custom-skills";

export function NewSkillPage() {
  const [, navigate] = useLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [attachments, setAttachments] = useState<ContextFile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const addFiles = async (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const remaining = Math.max(0, MAX_CONTEXT_FILES - attachments.length);
    if (remaining === 0) {
      setError(`You can add up to ${MAX_CONTEXT_FILES} attachments per skill.`);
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
    setAttachments((current) => [
      ...current,
      ...entries.filter((entry): entry is ContextFile => Boolean(entry)),
    ]);
    setError(null);
  };

  const create = () => {
    const trimmedName = name.trim();
    const trimmedInstructions = instructions.trim();
    if (!trimmedName) {
      setError("Give this skill a name.");
      return;
    }
    if (!trimmedInstructions) {
      setError("Describe what this skill should do.");
      return;
    }
    const existing = loadCustomSkills();
    if (existing.length >= CUSTOM_SKILL_LIMITS.maxSkills) {
      setError(`You can create up to ${CUSTOM_SKILL_LIMITS.maxSkills} skills.`);
      return;
    }
    const nextSkills = [
      ...existing,
      createCustomSkill({
        name: trimmedName,
        instructions: trimmedInstructions,
        attachments,
      }),
    ];
    saveCustomSkills(nextSkills);
    void saveServerSkills(nextSkills);
    navigate("/build/connectors?tab=skills");
  };

  const cancel = () => navigate("/build/connectors?tab=skills");

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="narrow" className="max-w-[760px] px-5 pb-20 pt-10 md:px-8">
        <TextInput
          variant="ghost"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Untitled Skill"
          maxLength={CUSTOM_SKILL_LIMITS.maxName}
          autoFocus
          aria-label="Skill name"
          className="-ml-1 h-auto max-md:h-auto rounded-[6px] px-1 py-0 text-[14px] font-normal leading-[1.8] [&_input]:text-[var(--rocko-ink-soft)] [&_input]:placeholder:text-[var(--rocko-faint)]"
        />

        <Textarea
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          placeholder="Write the instructions Rocko should follow. Describe when this skill applies and exactly how the task should be done."
          maxLength={CUSTOM_SKILL_LIMITS.maxInstructions}
          aria-label="Skill instructions"
          className="mt-1 min-h-[300px] resize-y rounded-none border-0 bg-transparent px-0 py-0 text-[14px] leading-[1.8] text-[var(--rocko-ink-soft)] placeholder:text-[var(--rocko-faint)]"
        />

        <section className="mt-10 border-t border-[var(--rocko-line)] pt-7">
          <SectionHeading
            title="Attachments"
            action={
              <span className="text-[11px] text-[var(--rocko-faint)]">
                {attachments.length === 0
                  ? "No files"
                  : `${attachments.length} ${attachments.length === 1 ? "file" : "files"}`}
              </span>
            }
          />

          {attachments.length === 0 ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="group mt-1 flex w-full items-center gap-2 rounded-[8px] px-1.5 py-2 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
            >
              <HugeiconsIcon
                icon={Add01Icon}
                size={13}
                strokeWidth={2}
                className="shrink-0 text-[var(--rocko-faint)]"
              />
              <span className="text-[12px] font-medium text-[var(--rocko-muted)] transition-colors group-hover:text-[var(--rocko-fg)]">
                Upload files
              </span>
            </button>
          ) : (
            <>
              <ul className="mt-2 divide-y divide-[var(--rocko-line)]">
                {attachments.map((file) => (
                  <li key={file.id} className="group py-3">
                    <div className="flex items-center gap-2.5">
                      <HugeiconsIcon
                        icon={File02Icon}
                        size={14}
                        strokeWidth={1.8}
                        className="shrink-0 text-[var(--rocko-muted)]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium leading-tight text-[var(--rocko-fg)]">
                          {file.name}
                        </p>
                        <p className="mt-1 text-[11px] leading-none text-[var(--rocko-faint)]">
                          {contextFileType(file)} · {formatContextFileSize(file.size)}
                        </p>
                      </div>
                      <IconButton
                        type="button"
                        design="ghost"
                        size="xs"
                        onClick={() =>
                          setAttachments((current) =>
                            current.filter((item) => item.id !== file.id),
                          )
                        }
                        aria-label={`Remove ${file.name}`}
                        className="opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
                      >
                        <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={1.8} />
                      </IconButton>
                    </div>
                    {file.text ? (
                      <details className="mt-2 pl-6">
                        <summary className="cursor-pointer text-[11px] font-medium text-[var(--rocko-muted)] hover:text-[var(--rocko-fg)]">
                          View context
                        </summary>
                        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-[8px] bg-[var(--rocko-fill)] p-3 text-[11px] leading-[1.55] text-[var(--rocko-ink-soft)]">
                          {file.text}
                        </pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="group mt-1 flex w-full items-center gap-2 rounded-[8px] px-1.5 py-2 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
              >
                <HugeiconsIcon
                  icon={Add01Icon}
                  size={13}
                  strokeWidth={2}
                  className="shrink-0 text-[var(--rocko-faint)]"
                />
                <span className="text-[12px] font-medium text-[var(--rocko-muted)] transition-colors group-hover:text-[var(--rocko-fg)]">
                  Add files
                </span>
              </button>
            </>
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
        </section>

        {error ? (
          <p className="mt-5 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
            {error}
          </p>
        ) : null}

        <div className="mt-10 flex items-center justify-between gap-3">
          <Button type="button" design="pill-ghost" size="sm" onClick={cancel}>
            Cancel
          </Button>
          <Button
            type="button"
            design="pill"
            size="sm"
            onClick={create}
            disabled={!name.trim() || !instructions.trim()}
          >
            Create skill
          </Button>
        </div>
      </PageShell>
    </div>
  );
}
