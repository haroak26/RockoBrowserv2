import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import {
  Bold,
  Link2,
  List,
  ListOrdered,
  RemoveFormatting,
  Strikethrough,
  Underline,
} from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { cn } from "@/lib/utils";

export type RichTextEditorHandle = {
  focus: () => void;
  insertText: (text: string) => void;
};

type RichTextEditorProps = {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  className?: string;
  ariaLabel?: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSafeLink(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return true;
  return /^[\w.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed);
}

function normalizeLink(value: string): string {
  const trimmed = value.trim();
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    { value, onChange, placeholder = "Write your update…", readOnly = false, className, ariaLabel },
    ref,
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const lastValueRef = useRef(value);
    const savedRangeRef = useRef<Range | null>(null);
    const [linkOpen, setLinkOpen] = useState(false);
    const [linkUrl, setLinkUrl] = useState("");
    const [linkText, setLinkText] = useState("");
    const [linkError, setLinkError] = useState<string | null>(null);

    const emit = useCallback(() => {
      const editor = editorRef.current;
      if (!editor) return;
      const text = (editor.textContent ?? "").replace(/\u200b/g, "").trim();
      const html = text ? editor.innerHTML : "";
      lastValueRef.current = html;
      onChange(html);
    }, [onChange]);

    useEffect(() => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.innerHTML = value;
      lastValueRef.current = value;
      try {
        document.execCommand("defaultParagraphSeparator", false, "p");
        document.execCommand("styleWithCSS", false, "false");
      } catch {
        return;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      const editor = editorRef.current;
      if (!editor) return;
      if (value === lastValueRef.current) return;
      if (editor.innerHTML !== value) editor.innerHTML = value;
      lastValueRef.current = value;
    }, [value]);

    const focusEditor = useCallback(() => {
      editorRef.current?.focus();
    }, []);

    const insertText = useCallback(
      (text: string) => {
        const editor = editorRef.current;
        if (!editor || readOnly) return;
        editor.focus();
        const selection = window.getSelection();
        let range: Range | null = null;
        if (selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
          range = selection.getRangeAt(0);
        }
        if (!range) {
          range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
        }
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
        emit();
      },
      [emit, readOnly],
    );

    useImperativeHandle(ref, () => ({ focus: focusEditor, insertText }), [focusEditor, insertText]);

    const runCommand = useCallback(
      (command: string, commandValue?: string) => {
        if (readOnly) return;
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus();
        try {
          document.execCommand("styleWithCSS", false, "false");
          document.execCommand(command, false, commandValue);
        } finally {
          emit();
        }
      },
      [emit, readOnly],
    );

    const openLink = useCallback(() => {
      if (readOnly) return;
      const editor = editorRef.current;
      if (!editor) return;
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
        const range = selection.getRangeAt(0);
        savedRangeRef.current = range.cloneRange();
        setLinkText(range.toString());
      } else {
        savedRangeRef.current = null;
        setLinkText("");
      }
      setLinkUrl("");
      setLinkError(null);
      setLinkOpen(true);
    }, [readOnly]);

    const closeLink = useCallback(() => {
      setLinkOpen(false);
      setLinkError(null);
      window.setTimeout(() => editorRef.current?.focus(), 0);
    }, []);

    const applyLink = useCallback(() => {
      if (!isSafeLink(linkUrl)) {
        setLinkError("Use a full URL, like https://example.com");
        return;
      }
      const editor = editorRef.current;
      if (!editor) return;
      const url = normalizeLink(linkUrl);
      const text = linkText.trim();
      editor.focus();
      const selection = window.getSelection();
      if (savedRangeRef.current) {
        selection?.removeAllRanges();
        selection?.addRange(savedRangeRef.current);
      }
      if (text) {
        const range = savedRangeRef.current;
        if (range) {
          range.deleteContents();
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.textContent = text;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
          range.insertNode(anchor);
          const after = document.createRange();
          after.setStartAfter(anchor);
          after.collapse(true);
          selection?.removeAllRanges();
          selection?.addRange(after);
        } else {
          document.execCommand(
            "insertHTML",
            false,
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`,
          );
        }
      } else {
        const hasSelection = Boolean(savedRangeRef.current && !savedRangeRef.current.collapsed);
        if (hasSelection) {
          document.execCommand("createLink", false, url);
        } else if (savedRangeRef.current) {
          document.execCommand(
            "insertHTML",
            false,
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`,
          );
        }
      }
      editor.querySelectorAll("a[href]").forEach((anchor) => {
        anchor.setAttribute("target", "_blank");
        anchor.setAttribute("rel", "noopener noreferrer");
      });
      emit();
      setLinkOpen(false);
      setLinkError(null);
    }, [emit, linkText, linkUrl]);

    const removeLink = useCallback(() => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      const selection = window.getSelection();
      if (savedRangeRef.current) {
        selection?.removeAllRanges();
        selection?.addRange(savedRangeRef.current);
      }
      document.execCommand("unlink", false);
      emit();
      setLinkOpen(false);
      setLinkError(null);
    }, [emit]);

    const onPaste = useCallback(
      (event: ClipboardEvent<HTMLDivElement>) => {
        if (readOnly) return;
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain");
        document.execCommand("insertText", false, text);
        emit();
      },
      [emit, readOnly],
    );

    const toolbarButtonClass =
      "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-fg-muted transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-40";

    return (
      <div
        className={cn(
          "overflow-hidden rounded-[10px] border border-[hsl(var(--surface-hover))] bg-background",
          className,
        )}
      >
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-0.5 border-b border-[hsl(var(--surface-hover))] px-1.5 py-1.5">
            <button
              type="button"
              aria-label="Bold"
              title="Bold"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => runCommand("bold")}
            >
              <Bold size={14} strokeWidth={2.25} />
            </button>
            <button
              type="button"
              aria-label="Underline"
              title="Underline"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => runCommand("underline")}
            >
              <Underline size={14} strokeWidth={2.25} />
            </button>
            <button
              type="button"
              aria-label="Strikethrough"
              title="Strikethrough"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => runCommand("strikeThrough")}
            >
              <Strikethrough size={14} strokeWidth={2.25} />
            </button>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-[hsl(var(--surface-hover))]" />
            <button
              type="button"
              aria-label="Add link"
              title="Add link"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={openLink}
            >
              <Link2 size={14} strokeWidth={2.25} />
            </button>
            <button
              type="button"
              aria-label="Bulleted list"
              title="Bulleted list"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => runCommand("insertUnorderedList")}
            >
              <List size={14} strokeWidth={2.25} />
            </button>
            <button
              type="button"
              aria-label="Numbered list"
              title="Numbered list"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => runCommand("insertOrderedList")}
            >
              <ListOrdered size={14} strokeWidth={2.25} />
            </button>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-[hsl(var(--surface-hover))]" />
            <button
              type="button"
              aria-label="Clear formatting"
              title="Clear formatting"
              className={toolbarButtonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => runCommand("removeFormat")}
            >
              <RemoveFormatting size={14} strokeWidth={2.25} />
            </button>
          </div>
        )}

        {linkOpen && !readOnly && (
          <div className="border-b border-[hsl(var(--surface-hover))] bg-surface-hover/30 px-3 py-3">
            <div className="space-y-2">
              <TextInput
                value={linkUrl}
                onChange={(event) => {
                  setLinkUrl(event.target.value);
                  setLinkError(null);
                }}
                size="sm"
                placeholder="https://example.com"
                aria-label="Link URL"
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyLink();
                  }
                  if (event.key === "Escape") closeLink();
                }}
              />
              <TextInput
                value={linkText}
                onChange={(event) => setLinkText(event.target.value)}
                size="sm"
                placeholder="Link text (optional)"
                aria-label="Link text"
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyLink();
                  }
                  if (event.key === "Escape") closeLink();
                }}
              />
              {linkError && <p className="text-[11.5px] font-medium text-danger">{linkError}</p>}
              <div className="flex items-center justify-between gap-2">
                <Button design="pill-ghost" size="xs" type="button" onClick={removeLink}>
                  Remove link
                </Button>
                <div className="flex items-center gap-1.5">
                  <Button design="pill-secondary" size="xs" type="button" onClick={closeLink}>
                    Cancel
                  </Button>
                  <Button design="pill" size="xs" type="button" onClick={applyLink}>
                    Apply
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="relative">
          {!value && !readOnly && (
            <span className="pointer-events-none absolute left-3 top-3 text-[13.5px] leading-[1.7] text-fg-faint">
              {placeholder}
            </span>
          )}
          <div
            ref={editorRef}
            role="textbox"
            aria-label={ariaLabel ?? "Message"}
            aria-multiline="true"
            contentEditable={!readOnly}
            suppressContentEditableWarning
            onInput={emit}
            onBlur={emit}
            onPaste={onPaste}
            className={cn(
              "min-h-[210px] px-3 py-3 text-[13.5px] leading-[1.7] text-foreground outline-none",
              "[&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2",
              "[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-[hsl(var(--border))] [&_blockquote]:pl-3 [&_blockquote]:text-fg-muted",
              "[&_em]:italic [&_h1]:mb-2 [&_h1]:text-[20px] [&_h1]:font-semibold [&_h1]:leading-tight [&_h2]:mb-2 [&_h2]:text-[17px] [&_h2]:font-semibold [&_h2]:leading-tight [&_h3]:mb-2 [&_h3]:text-[15px] [&_h3]:font-semibold [&_h3]:leading-tight",
              "[&_li]:mb-1 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-3 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_u]:underline [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5",
              readOnly && "min-h-0 bg-transparent px-0 py-0",
            )}
          />
        </div>
      </div>
    );
  },
);
