import { useEffect, useRef, useState } from "react";

/**
 * The writing block: a plain editable card with no header. The user can
 * rewrite the draft in place, and streaming updates stop overwriting the
 * text as soon as the user touches it.
 */
export function WritingView({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  const [value, setValue] = useState(text);
  const [dirty, setDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!dirty && text !== value) setValue(text);
  }, [text, dirty, value]);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.style.height = "auto";
    area.style.height = `${Math.max(96, area.scrollHeight)}px`;
  }, [value]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_600);
    } catch {
      // Clipboard access can fail in insecure contexts.
    }
  };

  return (
    <div className="group/writing relative rounded-[14px] border border-[var(--rocko-border)] bg-[var(--rocko-soft)] transition-colors focus-within:border-[var(--rocko-accent)]">
      <button
        type="button"
        onClick={copy}
        className="absolute right-3 top-3 rounded-md border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-2 py-1 text-[11px] font-medium text-[var(--rocko-muted)] opacity-0 transition-opacity group-hover/writing:opacity-100 focus:opacity-100"
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <textarea
        ref={areaRef}
        value={value}
        spellCheck
        rows={4}
        aria-label="Editable draft"
        onChange={(event) => {
          setDirty(true);
          setValue(event.target.value);
        }}
        className="w-full resize-none overflow-hidden bg-transparent px-4 py-4 pr-16 text-[15px] leading-[1.7] text-[var(--rocko-fg)] outline-none placeholder:text-[var(--rocko-muted)]"
      />
      {streaming && !dirty ? (
        <p className="px-4 pb-3 text-[11px] text-[var(--rocko-muted)]">
          Writing the draft...
        </p>
      ) : null}
    </div>
  );
}
