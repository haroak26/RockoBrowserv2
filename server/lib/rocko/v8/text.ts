import { stripReasoningPreamble, looksLikeReasoning } from "@shared/reasoning";
import { fixTypos, normalizeTerms, typoHint } from "@shared/typos";

export { fixTypos, normalizeTerms, typoHint };

const INVISIBLE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;
const WIDE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const LONG_QUOTE = /["“]([^"”]{1_200,})["”]/;
const LIST_MARKER = /^(\s*)([-*+]|\d{1,2}[.)])\s+/;

export function stripInvisible(value: string): string {
  return value.replace(INVISIBLE, "").replace(WIDE_SPACES, " ");
}

export function stripEmDashes(value: string): string {
  return value
    .replace(/(\d)\s*[\u2013\u2014]\s*(\d)/g, "$1-$2")
    .replace(/\s*[\u2014]\s*/g, ", ")
    .replace(/\s*[\u2013]\s*/g, ", ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,/g, ",");
}

export function stripThinkTags(value: string): string {
  return value
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .replace(/<\|(?:analysis|reasoning)\|>[\s\S]*?<\|end\|>/gi, "")
    .replace(/^\s*(?:analysis|reasoning)\s*:\s*/i, "");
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

const FILLER_OPENER = /^(?:sure|certainly|of course|absolutely|great question|good question)(?:[!,.]\s*|\s*$)/i;
const HERE_LEAD =
  /^(?:here(?:'s| is)\s+(?:the|a|an|my|your)?\s*(?:answer|response|comparison|breakdown|summary|plan|explanation|list|overview)\s*:\s*)/i;
const FILLER_CLOSER =
  /^(?:i hope (?:this|that) helps|let me know if you (?:need|have)|feel free to (?:ask|reach out)|happy to help|is there anything else)\b[^\n]*[.!?]?$/i;

export function stripFillerOpeners(value: string): string {
  let text = value.trimStart();
  const opener = FILLER_OPENER.exec(text);
  if (opener) text = text.slice(opener[0].length).trimStart();
  const lead = HERE_LEAD.exec(text);
  if (lead) text = text.slice(lead[0].length).trimStart();
  return text || value;
}

export function stripFillerClosers(value: string): string {
  const lines = value.split("\n");
  const fenceAt: boolean[] = [];
  let inFence = false;
  for (const line of lines) {
    fenceAt.push(inFence);
    if (/^\s*```/.test(line)) inFence = !inFence;
  }

  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  while (end > 0) {
    const index = end - 1;
    if (fenceAt[index]) break;
    if (!FILLER_CLOSER.test(lines[index].trim())) break;
    end = index;
    while (end > 0 && !lines[end - 1].trim()) end -= 1;
  }
  return lines.slice(0, end).join("\n");
}

export function stripHorizontalRules(value: string): string {
  const kept: string[] = [];
  let inFence = false;
  for (const line of value.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      kept.push(line);
      continue;
    }
    if (!inFence && /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The client renders sources from the search events; a Sources heading the
 * writer added duplicates that strip. Numbered citations [n] always survive.
 */
export function stripSourceSections(value: string): string {
  return value
    .replace(
      /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?(?:sources?|references?|citations?)\s*(?:\*\*)?\s*:?\s*\n[\s\S]*$/i,
      "",
    )
    .replace(/【[^】]*】/g, "")
    .replace(/\[\s*\d+\s*†[^\]]*\]/g, "")
    .trim();
}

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

export function normalizeSpacing(value: string): string {
  return stripInvisible(value)
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function dedupeParagraphs(value: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const paragraph of value.split(/\n{2,}/)) {
    const key = paragraph
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (key.length >= 40) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(paragraph);
  }
  return kept.join("\n\n");
}

/** Raw URLs never ship in prose; linked images keep their URL. */
export function stripRawUrls(value: string): string {
  return value
    .replace(/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/g, (_match, url: string) => `[[IMG:${url}]]`)
    .replace(/```[\s\S]*?```/g, (block) => `[[FENCE:${encodeURIComponent(block)}]]`)
    .replace(/(?<!\()https?:\/\/[^\s<>"')]+/g, "")
    .replace(/\[\[IMG:([^\]]+)\]\]/g, (_match, url: string) => `![image](${url})`)
    .replace(/\[\[FENCE:([^\]]+)\]\]/g, (_match, block: string) => decodeURIComponent(block))
    .replace(/[ \t]+([.,;:!?])/g, "$1");
}

export function cleanAnswerText(raw: string): string {
  let text = stripInvisible(raw)
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .trim();
  const lastClose = [...text.matchAll(/<\/think[^>]*>/gi)].pop();
  if (lastClose?.index !== undefined) {
    const after = text.slice(lastClose.index + lastClose[0].length).trim();
    if (after.length > 40) text = after;
    else text = text.replace(/<\/think[^>]*>/gi, "");
  }
  if (!text) return "";
  text = stripFillerOpeners(text);
  const withoutReasoning = stripReasoningPreamble(text, { task: "chat", layout: "reply" });
  if (withoutReasoning.trim()) {
    text = withoutReasoning;
  } else if (looksLikeReasoning(text, { task: "chat", layout: "reply" }).confidence >= 0.8) {
    // The whole draft was meta-commentary. Ship nothing rather than leak it.
    return "";
  }
  text = stripThinkTags(text);
  text = stripHorizontalRules(text);
  text = fixTypos(text);
  text = stripSourceSections(text);
  text = stripSourceListBlock(text);
  text = text
    .replace(/\n(?:\[\d+\]\s+[^\n]+\n?){2,}$/g, "")
    .trim();
  text = stripEmDashes(text);
  text = normalizeLists(text);
  text = stripFillerClosers(text);
  text = normalizeSpacing(text);
  text = dedupeParagraphs(text);
  text = stripRawUrls(text);
  return text.trim();
}
