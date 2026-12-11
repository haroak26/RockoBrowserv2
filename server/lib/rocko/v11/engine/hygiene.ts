import { stripEmDashes } from "../../shared/text";
import type { Correction } from "./types";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAsciiWord(value: string): boolean {
  return /^[a-z][a-z'-]*$/i.test(value);
}

function editDistance(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 3) return 4;
  const previous = new Array<number>(b.length + 1);
  const current = new Array<number>(b.length + 1);
  for (let index = 0; index <= b.length; index += 1) previous[index] = index;
  for (let row = 1; row <= a.length; row += 1) {
    current[0] = row;
    for (let column = 1; column <= b.length; column += 1) {
      const cost = a[row - 1] === b[column - 1] ? 0 : 1;
      current[column] = Math.min(
        (previous[column] ?? 0) + 1,
        (current[column - 1] ?? 0) + 1,
        (previous[column - 1] ?? 0) + cost,
      );
    }
    for (let column = 0; column <= b.length; column += 1) {
      previous[column] = current[column] ?? 0;
    }
  }
  return previous[b.length] ?? 4;
}

/** Keep only plausible, well-formed corrections for this message. */
export function normalizeCorrections(
  corrections: Correction[],
  source: string,
): Correction[] {
  const loweredSource = source.toLowerCase();
  const seen = new Set<string>();
  const kept: Correction[] = [];
  for (const correction of corrections) {
    const from = correction.from.trim();
    const to = correction.to.trim();
    if (from.length < 3 || from.length > 60 || to.length < 1 || to.length > 60) {
      continue;
    }
    if (from.toLowerCase() === to.toLowerCase()) continue;
    if (!loweredSource.includes(from.toLowerCase())) continue;
    if (isAsciiWord(from) && isAsciiWord(to) && editDistance(from, to) > 3) {
      continue;
    }
    const key = from.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ from, to });
    if (kept.length >= 8) break;
  }
  return kept;
}

/**
 * Correct echoed misspellings. Small models sometimes copy the user's typo
 * even when told not to; this makes the fix deterministic instead of hoping
 * the model obeys a negative instruction.
 */
export function applyCorrections(
  text: string,
  corrections: Correction[],
  source: string,
): { text: string; applied: number } {
  let output = text;
  let applied = 0;
  for (const correction of normalizeCorrections(corrections, source)) {
    const pattern = new RegExp(`\\b${escapeRegExp(correction.from)}\\b`, "gi");
    output = output.replace(pattern, () => {
      applied += 1;
      return correction.to;
    });
  }
  return { text: output, applied };
}

/** Drop a trailing Sources/References section and tidy whitespace. */
export function cleanAnswer(text: string): string {
  return String(text || "")
    .replace(
      /(?:^|\n)\s*(?:\[\d+\]\s*)?(?:TASK|STEP)\s+(?:t?\d+)(?:\s*[·:—-]\s*[^\n]*)?\s*$/gim,
      "",
    )
    .replace(
      /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*|__)?(?:sources?|references?|citations?)(?:\s+(?:referenced|used|consulted|listed|below|for this answer))?(?:\*\*|__)?\s*:?\s*\n[\s\S]*$/i,
      "",
    )
    .replace(
      /^[ \t]*(?:[-*•]\s*)?(?:\*\*|__)?(?:sources?|references?|citations?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(?:\[\d+(?:\s*,\s*\d+)*\](?:\s*[,;/]\s*)?)+[ \t]*$/gim,
      "",
    )
    .replace(
      /(?:^|\n)\s*(?:\[(?:calculator|web_search|read_page|sandbox[^\]]*)\]\s*)+$/gi,
      "",
    )
    .replace(/\[(?:calculator|web_search|read_page|sandbox[^\]]*)\]/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .split("\n")
    .map((line) => stripEmDashes(line))
    .join("\n");
}

function continuationKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Drop paragraphs that the continuation repeated from the existing draft. */
function uniqueContinuation(base: string, next: string): string {
  const seen = new Set(
    base
      .split(/\n{2,}/)
      .map((paragraph) => continuationKey(paragraph))
      .filter((key) => key.length >= 60),
  );
  const kept: string[] = [];
  for (const paragraph of next.split(/\n{2,}/)) {
    const key = continuationKey(paragraph);
    if (!key) continue;
    if (key.length >= 60 && seen.has(key)) continue;
    if (key.length >= 60) seen.add(key);
    kept.push(paragraph.trim());
  }
  return kept.join("\n\n");
}

/** Join a truncation continuation onto the original answer without repeats. */
export function mergeContinuation(base: string, next: string): string {
  const trimmedBase = base.replace(/\s+$/, "");
  const hadLeadingSpace = /^\s/.test(next);
  const trimmedNext = uniqueContinuation(trimmedBase, next.replace(/^\s+/, ""));
  if (!trimmedNext) return trimmedBase;
  if (!trimmedBase) return trimmedNext;
  const tail = trimmedBase.slice(-240);
  for (let length = tail.length; length >= 40; length -= 8) {
    const candidate = tail.slice(-length);
    if (trimmedNext.startsWith(candidate)) {
      return `${trimmedBase}${trimmedNext.slice(candidate.length)}`;
    }
  }
  const last = trimmedBase.slice(-1);
  const first = trimmedNext.slice(0, 1);
  if (hadLeadingSpace) return `${trimmedBase} ${trimmedNext}`;
  if (/[.!?…\])}"']$/.test(last) && /[A-Z0-9"'([\]]/.test(first)) {
    return `${trimmedBase}\n\n${trimmedNext}`;
  }
  if (/[A-Za-z0-9]$/.test(last) && /[a-z0-9]/.test(first)) {
    return `${trimmedBase}${trimmedNext}`;
  }
  return `${trimmedBase} ${trimmedNext}`;
}
