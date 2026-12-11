import { useEffect, useMemo, useRef } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import type { WebSearchSource } from "@shared/search";
import { stripEmDashes } from "@shared/text";
import { cn } from "@/lib/utils";

const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "hr",
  "a",
  "img",
  "sup",
  "table",
  "div",
  "span",
  "button",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

const EMPTY_IMAGE_URLS: string[] = [];
const EMPTY_SOURCES: WebSearchSource[] = [];

const MARKDOWN_CLASSES = cn(
  "text-[length:var(--rocko-answer-size)] leading-[1.75] text-[color:var(--rocko-fg)] [font-family:var(--rocko-answer-font,inherit)] [text-wrap:pretty]",
  "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
  "[&_p]:my-0 [&_p]:leading-[1.75] [&_p+p]:mt-3.5",
  "[&_img]:my-3 [&_img]:block [&_img]:max-h-[420px] [&_img]:max-w-full [&_img]:rounded-[12px] [&_img]:object-cover [&_img]:ring-1 [&_img]:ring-black/5",
  "[&_strong]:font-semibold [&_b]:font-semibold [&_em]:italic [&_i]:italic",
  "[&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_li]:my-1 [&_li>p]:my-0 [&_li::marker]:text-[var(--rocko-faint)]",
  "[&_h1]:mt-6 [&_h1]:mb-2.5 [&_h1]:text-[24px] [&_h1]:font-semibold [&_h1]:leading-[1.2] [&_h1]:tracking-[-0.02em] [&_h1]:[text-wrap:balance]",
  "[&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-[19px] [&_h2]:font-semibold [&_h2]:leading-[1.3] [&_h2]:tracking-[-0.015em] [&_h2]:[text-wrap:balance]",
  "[&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-[17px] [&_h3]:font-semibold [&_h3]:leading-[1.35]",
  "[&_h4]:mt-4 [&_h4]:mb-1 [&_h4]:text-[15.5px] [&_h4]:font-semibold",
  "[&_a]:font-medium [&_a]:underline [&_a]:underline-offset-2 [&_a]:decoration-[var(--rocko-ghost)] [&_a]:decoration-dotted hover:[&_a]:decoration-[var(--rocko-fg)]",
  "[&_sup]:ml-0.5 [&_sup]:align-super [&_sup]:text-[10.5px] [&_sup]:leading-none [&_sup_a]:rounded-[4px] [&_sup_a]:bg-[var(--rocko-soft)] [&_sup_a]:px-1 [&_sup_a]:py-0.5 [&_sup_a]:no-underline",
  "[&_code]:rounded-[4px] [&_code]:bg-black/[0.06] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13.5px]",
  "[&_pre]:my-3.5 [&_pre]:overflow-x-auto [&_pre]:rounded-[12px] [&_pre]:border [&_pre]:border-[var(--rocko-border)] [&_pre]:bg-[var(--rocko-soft)] [&_pre]:p-4",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[13px] [&_pre_code]:leading-[1.65]",
  "[&_.marco-code-block]:my-4 [&_.marco-code-block]:overflow-hidden [&_.marco-code-block]:rounded-[12px] [&_.marco-code-block]:border [&_.marco-code-block]:border-[var(--rocko-border)]",
  "[&_.marco-code-block_pre]:my-0 [&_.marco-code-block_pre]:rounded-none [&_.marco-code-block_pre]:border-0",
  "[&_.marco-code-head]:flex [&_.marco-code-head]:items-center [&_.marco-code-head]:justify-between [&_.marco-code-head]:gap-3 [&_.marco-code-head]:border-b [&_.marco-code-head]:border-[var(--rocko-border)] [&_.marco-code-head]:bg-[var(--rocko-soft)] [&_.marco-code-head]:px-3.5 [&_.marco-code-head]:py-1.5",
  "[&_.marco-code-lang]:text-[11px] [&_.marco-code-lang]:font-medium [&_.marco-code-lang]:uppercase [&_.marco-code-lang]:tracking-[0.06em] [&_.marco-code-lang]:text-[var(--rocko-muted)]",
  "[&_.marco-code-copy]:rounded-[5px] [&_.marco-code-copy]:px-1.5 [&_.marco-code-copy]:py-0.5 [&_.marco-code-copy]:text-[11px] [&_.marco-code-copy]:font-medium [&_.marco-code-copy]:text-[var(--rocko-muted)] [&_.marco-code-copy:hover]:bg-black/[0.05] [&_.marco-code-copy:hover]:text-[var(--rocko-fg)]",
  "[&_blockquote]:my-3.5 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--rocko-border)] [&_blockquote]:pl-3.5 [&_blockquote]:italic [&_blockquote]:text-[var(--rocko-mid)]",
  "[&_hr]:my-5 [&_hr]:border-[var(--rocko-border)]",
  "[&_.marco-table-wrap]:my-4 [&_.marco-table-wrap]:w-full [&_.marco-table-wrap]:overflow-x-auto [&_.marco-table-wrap]:rounded-[10px] [&_.marco-table-wrap]:border [&_.marco-table-wrap]:border-black/[0.08] [&_.marco-table-wrap]:bg-[var(--rocko-surface)]",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-[13.5px] [&_table]:leading-[1.5]",
  "[&_thead]:bg-[var(--rocko-fill)]",
  "[&_th]:whitespace-nowrap [&_th]:border-b [&_th]:border-[color-mix(in_srgb,var(--rocko-fg)_8%,transparent)] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:text-[12px] [&_th]:font-medium [&_th]:tracking-[0.01em] [&_th]:text-[var(--rocko-mid)]",
  "[&_td]:border-b [&_td]:border-black/[0.06] [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_td]:leading-[1.55] [&_tbody_tr:last-child_td]:border-b-0",
  "[&_tbody_tr:nth-child(even)]:bg-[var(--rocko-hover-fill)]",
  "[&_tbody_tr:hover]:bg-[var(--rocko-hover)]",
  "[&_tbody_td:first-child]:font-medium [&_tbody_td:first-child]:text-[var(--rocko-fg)]",
);

function isListLine(line: string): boolean {
  return /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
}

function splitInlineBullets(line: string): string {
  if (!line.trim() || /^\s*(?:\||#|>|```)/.test(line)) return line;
  const pattern = /(?<=\S)\s+[-•]\s+(?=(?:\*\*)?[A-Z0-9][^\n]{0,120}?:)/;
  const match = pattern.exec(line);
  if (!match) return line;
  const before = line.slice(0, match.index);
  if (!/[:.!?]/.test(before)) return line;
  return line.replace(
    /(?<=\S)\s+[-•]\s+(?=(?:\*\*)?[A-Z0-9][^\n]{0,120}?:)/g,
    "\n- ",
  );
}

function normalizeMarkdown(text: string): string {
  const cleaned = stripEmDashes(text)
    .replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, "")
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ")
    .replace(/[\u2028\u2029]/g, "\n");
  const lines = cleaned.split("\n");
  const normalized: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      normalized.push(line);
      continue;
    }
    if (inFence || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      normalized.push(line);
      continue;
    }
    const cleanedLine = line
      .replace(/^(\s*)[•·‣▪◦]\s*/, "$1- ")
      .replace(/^(\s*)-(?!-)(\S)/, "$1- $2")
      .replace(/^(\s*\d+[.)])(\S)/, "$1 $2")
      .replace(/[ \t]+$/, "");
    for (const segment of splitInlineBullets(cleanedLine).split("\n")) {
      normalized.push(segment);
    }
  }

  const output: string[] = [];
  for (const line of normalized) {
    const previous = output[output.length - 1];
    if (
      isListLine(line) &&
      previous !== undefined &&
      previous.trim() !== "" &&
      !isListLine(previous) &&
      !/^\s*(?:>|```)/.test(previous)
    ) {
      output.push("");
    }
    if (
      !isListLine(line) &&
      line.trim() !== "" &&
      previous !== undefined &&
      isListLine(previous)
    ) {
      output.push("");
    }
    output.push(line);
  }
  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function withCitations(text: string, sources: WebSearchSource[]): string {
  if (sources.length === 0) return text;
  const lines = text.split("\n");
  let inFence = false;
  return lines
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/\[(\d{1,2})\]/g, (marker, raw: string) => {
        const index = Number.parseInt(raw, 10);
        const source = sources[index - 1];
        if (!source) return marker;
        const href = escapeAttribute(source.url);
        const title = escapeAttribute(source.title || source.url);
        return `<sup><a href="${href}" target="_blank" rel="noreferrer" title="${title}">${index}</a></sup>`;
      });
    })
    .join("\n");
}

export function MarkdownText({
  text,
  className,
  allowedImageUrls = EMPTY_IMAGE_URLS,
  preserveLinkText = true,
  sources = EMPTY_SOURCES,
}: {
  text: string;
  className?: string;
  allowedImageUrls?: string[];
  preserveLinkText?: boolean;
  sources?: WebSearchSource[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    let timer: number | null = null;
    const onClick = (event: MouseEvent) => {
      const target = (event.target as HTMLElement | null)?.closest(
        "[data-copy-code]",
      ) as HTMLElement | null;
      if (!target) return;
      const block = target.closest(".marco-code-block");
      const code = block?.querySelector("code")?.textContent ?? "";
      const clipboard = navigator.clipboard;
      if (!code || !clipboard) return;
      void clipboard.writeText(code).then(() => {
        target.textContent = "Copied";
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          target.textContent = "Copy";
          timer = null;
        }, 1400);
      }).catch(() => {});
    };
    root.addEventListener("click", onClick);
    return () => {
      root.removeEventListener("click", onClick);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  const imageKey = useMemo(
    () => allowedImageUrls.join("\u0000"),
    [allowedImageUrls],
  );
  const sourceKey = useMemo(
    () => sources.map((source) => `${source.title}\u0000${source.url}`).join("\u0000"),
    [sources],
  );

  const html = useMemo(() => {
    const allowedImages = new Set(allowedImageUrls);
    const renderer = new marked.Renderer();
    renderer.link = ({ href, text: label }) => {
      const safeHref = escapeAttribute(href);
      const content = preserveLinkText ? escapeAttribute(label ?? "") : "View source";
      return `<a href="${safeHref}" target="_blank" rel="noreferrer">${content}</a>`;
    };
    renderer.image = ({ href, text: alt }) => {
      if (!allowedImages.has(href)) return "";
      return `<img src="${escapeAttribute(href)}" alt="${escapeAttribute(alt)}" loading="lazy" referrerpolicy="no-referrer">`;
    };
    const defaultTable = renderer.table.bind(renderer);
    renderer.table = (token) => `<div class="marco-table-wrap">${defaultTable(token)}</div>`;
    renderer.code = ({ text, lang }) => {
      const language = (lang ?? "").split(/\s+/)[0].replace(/[^a-z0-9+#-]/gi, "").slice(0, 20);
      const label = language || "code";
      const className = language ? ` class="language-${language}"` : "";
      return [
        '<div class="marco-code-block">',
        '<div class="marco-code-head">',
        `<span class="marco-code-lang">${label}</span>`,
        '<button class="marco-code-copy" data-copy-code>Copy</button>',
        "</div>",
        `<pre><code${className}>${escapeHtml(text)}</code></pre>`,
        "</div>",
      ].join("");
    };

    const parsed = marked.parse(
      withCitations(normalizeMarkdown(text), sources),
      {
        async: false,
        gfm: true,
        breaks: true,
        renderer,
      },
    ) as string;
    return DOMPurify.sanitize(parsed, {
      ALLOWED_TAGS,
      ALLOWED_ATTR: [
        "href",
        "target",
        "rel",
        "src",
        "alt",
        "title",
        "width",
        "height",
        "class",
        "data-copy-code",
      ],
    });
  }, [text, imageKey, preserveLinkText, sourceKey]);

  return (
    <div
      ref={containerRef}
      className={cn(MARKDOWN_CLASSES, className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
