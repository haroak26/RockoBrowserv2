const INTERNAL_PREFIX =
  /^(?:\*\*|__)?\s*(?:(?:task|step)\s*\d+\s*(?:is\s*)?(?:complete|completed|done|finished)|(?:task|step)\s*\d+|outcome|result|summary|status)\s*(?:\*\*|__)?\s*[:\-–—]\s*(?:\*\*|__)?\s*/i;

const LEADING_MARKUP = /^[-*#>\d.\s]+/;

/**
 * Worker outcome lines occasionally start with harness language such as
 * "Task 1 complete:". That belongs to the trace, never to the user-facing
 * commentary or task summary.
 */
export function stripInternalLabels(value: string): string {
  let next = value.replace(/\s+/g, " ").trim();
  for (let pass = 0; pass < 3; pass += 1) {
    const cleaned = next.replace(INTERNAL_PREFIX, "").trim();
    if (cleaned === next) break;
    next = cleaned;
  }
  return next;
}

/** Truncate without cutting a word, and never leave a dangling separator. */
export function clipOnWord(value: string, max: number): string {
  const clean = value.trim();
  if (clean.length <= max) return clean;
  const window = clean.slice(0, Math.max(1, max - 1));
  const boundary = Math.max(
    window.lastIndexOf(" "),
    window.lastIndexOf("\n"),
    window.lastIndexOf("\t"),
  );
  const cut = window
    .slice(0, boundary > 0 ? boundary : window.length)
    .replace(/[\s,;:.!?\-–—]+$/, "")
    .trim();
  return cut ? `${cut}…` : `${window.trim()}…`;
}

/**
 * Normalize a task outcome line for storage, commentary and the final prompt.
 */
export function cleanOutcomeLine(value: string, max = 240): string {
  const lines = value
    .split(/\n+/)
    .map((line) => line.replace(LEADING_MARKUP, "").trim())
    .filter(Boolean);
  const candidate = lines[lines.length - 1] ?? "";
  return clipOnWord(stripInternalLabels(candidate), max);
}
