import { normalizeTerms, typoHint } from "@shared/typos";

export { normalizeTerms, typoHint };

const INVISIBLE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;
const WIDE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const LONG_QUOTE = /["“]([^"”]{1_200,})["”]/;

export function stripInvisible(value: string): string {
  return value.replace(INVISIBLE, "").replace(WIDE_SPACES, " ");
}

export function wordCount(value: string): number {
  return value.trim() ? value.trim().split(/\s+/).length : 0;
}

export function hasLongQuote(value: string): boolean {
  return LONG_QUOTE.test(value);
}

export function citationNumbers(value: string): number[] {
  return [...value.matchAll(/\[(\d{1,2})\]/g)]
    .map((match) => Number.parseInt(match[1], 10))
    .filter((entry) => Number.isFinite(entry));
}

/**
 * A stray reasoning block is a provider artifact, not style. The writer's
 * reasoning normally arrives in its own stream field and never gets here.
 */
export function stripThinkTags(value: string): string {
  return value
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .replace(/<\|(?:analysis|reasoning)\|>[\s\S]*?<\|end\|>/gi, "")
    .replace(/<\/?think[^>]*>/gi, "");
}

/**
 * The client renders sources from the search events; a Sources heading the
 * writer added duplicates that strip. Numbered citations [n] always survive.
 * CJK brackets and dagger citations are template artifacts, so they go too.
 */
export function stripSourceArtifacts(value: string): string {
  return value
    .replace(
      /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?(?:sources?|references?|citations?)\s*(?:\*\*)?\s*:?\s*\n[\s\S]*$/i,
      "",
    )
    .replace(/【[^】]*】/g, "")
    .replace(/\[\s*\d+\s*†[^\]]*\]/g, "")
    .trim();
}

/** A trailing paragraph that is nothing but "[1] url [2] url" lines. */
export function stripSourceListBlock(value: string): string {
  const paragraphs = value.split(/\n{2,}/);
  const index = paragraphs.findIndex(
    (paragraph) =>
      /^\s*\[\d+\]\s+\S/.test(paragraph) &&
      (paragraph.match(/\[\d+\]/g) ?? []).length >= 2,
  );
  if (index < 0) return value;
  return paragraphs.slice(0, index).join("\n\n").trim();
}

export function normalizeLists(value: string): string {
  const lines = value.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    out.push(
      line
        .replace(/^(\s*)[•·‣▪◦]\s*/, "$1- ")
        .replace(/^(\s*)-(?!-)(\S)/, "$1- $2")
        .replace(/^(\s*\d+[.)])(\S)/, "$1 $2")
        .replace(/[ \t]+$/, ""),
    );
  }

  const spaced: string[] = [];
  const isList = (line: string) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
  for (const line of out) {
    const previous = spaced[spaced.length - 1];
    if (
      isList(line) &&
      previous !== undefined &&
      previous.trim() !== "" &&
      !isList(previous) &&
      !/^\s*(?:>|```)/.test(previous)
    ) {
      spaced.push("");
    }
    if (
      !isList(line) &&
      line.trim() !== "" &&
      previous !== undefined &&
      isList(previous)
    ) {
      spaced.push("");
    }
    spaced.push(line);
  }
  return spaced.join("\n");
}

/**
 * Light spacing polish only, and never inside code fences. Collapsing runs
 * of spaces outside fences is safe; inside a fence they are indentation.
 */
export function normalizeSpacing(value: string): string {
  const cleaned = stripInvisible(value).replace(/\r\n/g, "\n");
  const lines = cleaned.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line.replace(/[ \t]+$/, ""));
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    out.push(line.replace(/[ \t]+$/g, "").replace(/[ \t]{2,}/g, " "));
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The v8.5 output contract: remove provider artifacts and obvious layout
 * accidents, then stop. Em dashes, conversational openers and closers,
 * URLs and the model's own phrasing ship exactly as written. Nothing here
 * rewrites style.
 */
export function cleanAnswerText(raw: string): string {
  let text = raw;
  text = stripThinkTags(text);
  text = stripSourceArtifacts(text);
  text = stripSourceListBlock(text);
  text = text
    .replace(/\n(?:\[\d+\]\s+[^\n]+\n?){2,}$/g, "")
    .trim();
  text = normalizeLists(text);
  text = normalizeSpacing(text);
  return text.trim();
}
