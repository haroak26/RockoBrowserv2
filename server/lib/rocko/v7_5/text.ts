import { stripReasoningPreamble, looksLikeReasoning } from "@shared/reasoning";
import { fixTypos, normalizeTerms, typoHint } from "@shared/typos";

export { fixTypos, normalizeTerms, typoHint };

const INVISIBLE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;
const WIDE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const META_LINE =
  /^(?:final answer|finished answer|answer|response)\s*:\s*(?:.*)?$/i;
const WORD_COUNT =
  /^\s*\*?\(?word count\b.*$|^\s*\*?\(\d+\s*words?\)?\*?\s*$/i;
const SCAFFOLD =
  /^(?:[A-Z][A-Za-z0-9_]*\s*=\s*[A-Z][A-Za-z0-9_]*\(|root\s*=|helper definitions\s*:)/;
const SOURCES_HEADING =
  /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?(?:sources?|references?|citations?)\s*(?:\*\*)?\s*:?\s*(?:\n|$)/i;
const LONG_QUOTE = /["“]([^"”]{1_200,})["”]/;
const RAW_URL = /https?:\/\/[^\s<>"')]+/i;


export function removeTrailingDuplicateTitle(value: string): string {
  const lines = value.split("\n");
  const nonEmpty = lines.filter((line) => line.trim());
  if (nonEmpty.length < 2) return value;
  const first = nonEmpty[0].trim();
  const last = nonEmpty[nonEmpty.length - 1].trim();
  if (first !== last) return value;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index].trim()) continue;
    lines.splice(index, 1);
    break;
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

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

export const PLACEHOLDER_TOKEN =
  /^\[(?:Name|Recipient|Location|Venue|Address|Date|Time|Deadline|Company|Organisation|Organization|Project|Event|Topic|Subject|Title|Role|Position|Team)\]$/;

export function stripPlaceholders(value: string, userName?: string): string {
  return value
    .replace(/\[(?:brief\s+)?reason[^\]]*\]/gi, "an unforeseen issue")
    .replace(/\[(?![Dd]ate\])[^\]]*[Dd]ate[^\]]*\]/gi, "next week")
    .replace(/\[(?:your\s+|my\s+)name[^\]]*\]/gi, userName ?? "")
    .replace(/\[(?:project|company|client|topic|subject)\s[^\]]*\]/gi, "")
    .replace(/\[(?:insert|tbd|placeholder)[^\]]*\]/gi, "")
    .replace(
      /\[(?![0-9]+\])(?:[^\[\]\n]{2,80})\](?!\()/g,
      (match) => (PLACEHOLDER_TOKEN.test(match) ? match : ""),
    )
    .replace(/\{\{[^}]+\}\}/g, "")
    .replace(/\n+\s*\*?\(?word count[^\n]*$/i, "")
    .trim();
}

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

export function removeMetaLines(value: string): string {
  const kept: string[] = [];
  let inFence = false;
  let skipFence = false;
  let fence: string[] = [];
  let inHelper = false;
  for (const line of value.split("\n")) {
    const trimmed = line.trim();
    if (/^\s*```/.test(line)) {
      if (inFence) {
        if (!skipFence) kept.push(...fence, line);
        inFence = false;
        skipFence = false;
        fence = [];
      } else {
        inFence = true;
        fence = [line];
      }
      continue;
    }
    if (inFence) {
      fence.push(line);
      if (/^\s*(?:root|Root)\s*=|^\s*helper definitions\s*:/i.test(trimmed)) {
        skipFence = true;
      }
      continue;
    }
    if (/^helper definitions\s*:/i.test(trimmed)) {
      inHelper = true;
      continue;
    }
    if (inHelper) {
      if (
        !trimmed ||
        SCAFFOLD.test(trimmed) ||
        /^[A-Z][A-Za-z0-9_]*\s*=/.test(trimmed)
      ) {
        continue;
      }
      inHelper = false;
    }
    if (SCAFFOLD.test(trimmed)) continue;
    if (META_LINE.test(trimmed)) continue;
    if (/^image\s*:?\s*$/i.test(trimmed)) continue;
    if (WORD_COUNT.test(trimmed)) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

export function dedupeParagraphs(value: string): string {
  const seen = new Set<string>();
  const paragraphs = value.split(/\n{2,}/);
  const kept: string[] = [];
  for (const paragraph of paragraphs) {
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

export function hasSourceHeading(value: string): boolean {
  return SOURCES_HEADING.test(value);
}

export function hasLongQuote(value: string): boolean {
  return LONG_QUOTE.test(value);
}

export function hasRawUrl(value: string): boolean {
  const withoutImages = value.replace(/!\[[^\]]*\]\(https?:\/\/[^)]+\)/g, "");
  return RAW_URL.test(withoutImages);
}

export function imageUrls(value: string): string[] {
  return [...value.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)].map(
    (match) => match[1],
  );
}

export function citationNumbers(value: string): number[] {
  return [...value.matchAll(/\[(\d{1,2})\]/g)]
    .map((match) => Number.parseInt(match[1], 10))
    .filter((value) => Number.isFinite(value));
}

export function hasHeading(value: string): boolean {
  return /^\s*#{1,6}\s+\S/m.test(value);
}

export function headingCount(value: string): number {
  return (value.match(/^\s*#{1,6}\s+\S/gm) ?? []).length;
}

export function hasTable(value: string): boolean {
  return /^\s*\|.+\|\s*$/m.test(value) && /\|\s*:?-{2,}/.test(value);
}

export function stripRawUrls(value: string): string {
  return value.replace(
    /(?<!\()https?:\/\/[^\s<>"')]+/g,
    "",
  ).replace(/[ \t]+([.,;:!?])/g, "$1");
}


const FILLER_OPENER = /^(?:sure|certainly|of course|absolutely|great question|good question)(?:[!,.]\s*|\s*$)/i;
const HERE_PREFIX = /^(?:here(?:'s| is)\b[^\n:]{0,80}:\s*)/i;
const HERE_LEAD =
  /^(?:here(?:'s| is)\s+(?:the|a|an|my|your)?\s*(?:answer|response|comparison|breakdown|summary|plan|explanation|list|overview)\s*:\s*)/i;
const FILLER_CLOSER =
  /^(?:i hope (?:this|that) helps|let me know if you (?:need|have)|feel free to (?:ask|reach out)|happy to help|is there anything else)\b[^\n]*[.!?]?$/i;
const TABLE_LINE = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const TABLE_PLACEHOLDER =
  /^(?:n\/?a|not specified(?: in (?:the )?(?:provided )?sources)?|not mentioned|no data(?: available)?|unknown|—|-|)$/i;

export function stripFillerOpeners(value: string): string {
  let text = value.trimStart();
  const opener = FILLER_OPENER.exec(text);
  if (opener) {
    text = text.slice(opener[0].length).trimStart();
    const here = HERE_PREFIX.exec(text);
    if (here) text = text.slice(here[0].length).trimStart();
  }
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

export function normalizeHeadingLevels(value: string, skillId: string): string {
  const lines = value.split("\n");
  let hasH1 = false;
  let scanningFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      scanningFence = !scanningFence;
      continue;
    }
    if (!scanningFence && /^#\s+\S/.test(line.trim())) {
      hasH1 = true;
      break;
    }
  }

  const shift = hasH1 && skillId !== "fact-file";
  const leveled: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      leveled.push(line);
      continue;
    }
    if (inFence) {
      leveled.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (/^#{1,6}\s*$/.test(trimmed)) continue;
    const heading = /^(#{1,6})\s+(\S.*)$/.exec(trimmed);
    if (heading && shift) {
      const level = Math.min(4, heading[1].length + 1);
      leveled.push(`${"#".repeat(level)} ${heading[2]}`);
      continue;
    }
    leveled.push(line);
  }

  const spaced: string[] = [];
  let spacingFence = false;
  for (let index = 0; index < leveled.length; index += 1) {
    const line = leveled[index];
    const fence = /^\s*```/.test(line);
    const heading = !spacingFence && !fence && /^#{1,6}\s+\S/.test(line.trim());
    const previous = spaced[spaced.length - 1];
    if (heading && previous !== undefined && previous.trim() !== "") {
      spaced.push("");
    }
    spaced.push(line);
    if (fence) spacingFence = !spacingFence;
    const next = leveled[index + 1];
    if (
      heading &&
      next !== undefined &&
      next.trim() !== "" &&
      !/^#{1,6}\s+\S/.test(next.trim())
    ) {
      spaced.push("");
    }
  }
  return spaced.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

function normalizeSeparatorCell(cell: string): string {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return `${left ? ":" : ""}---${right ? ":" : ""}`;
}

export function normalizeTableBlocks(value: string): string {
  const lines = value.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence || !TABLE_LINE.test(line)) {
      out.push(line);
      continue;
    }

    const block: string[] = [line];
    while (index + 1 < lines.length && TABLE_LINE.test(lines[index + 1])) {
      index += 1;
      block.push(lines[index]);
    }
    if (block.length < 2) {
      out.push(...block);
      continue;
    }

    const header = tableCells(block[0]);
    const rows = block.map((row, rowIndex) => {
      const cells = tableCells(row);
      while (cells.length < header.length) cells.push("—");
      return cells.slice(0, header.length).map((cell, cellIndex) => {
        if (rowIndex === 1 && TABLE_SEPARATOR.test(row)) {
          return normalizeSeparatorCell(cell);
        }
        return TABLE_PLACEHOLDER.test(cell) ? "—" : cell;
      });
    });
    const table = rows.map((cells) => `| ${cells.join(" | ")} |`);
    const previous = out[out.length - 1];
    if (previous !== undefined && previous.trim() !== "") out.push("");
    out.push(...table);
    const next = lines[index + 1];
    if (next !== undefined && next.trim() !== "") out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}



export function tableDominates(value: string): boolean {
  let tableLines = 0;
  let proseChars = 0;
  let inFence = false;
  for (const line of value.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (TABLE_LINE.test(line)) {
      tableLines += 1;
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || /^#{1,6}\s+/.test(trimmed)) continue;
    proseChars += trimmed.length;
  }
  return tableLines >= 4 && proseChars < 160;
}

export function tableToBullets(
  value: string,
  options: { onlyTwoColumn?: boolean } = {},
): string {
  const lines = value.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence || !TABLE_LINE.test(line)) {
      out.push(line);
      continue;
    }

    const block: string[] = [line];
    while (index + 1 < lines.length && TABLE_LINE.test(lines[index + 1])) {
      index += 1;
      block.push(lines[index]);
    }
    if (block.length < 2) {
      out.push(...block);
      continue;
    }
    const header = tableCells(block[0]);
    if (options.onlyTwoColumn && header.length !== 2) {
      out.push(...block);
      continue;
    }
    const dataStart = TABLE_SEPARATOR.test(block[1]) ? 2 : 1;
    const rows = block.slice(dataStart).map(tableCells);
    if (rows.length === 0) {
      out.push(...block);
      continue;
    }
    if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
    for (const row of rows) {
      const cells = row.map((cell) =>
        TABLE_PLACEHOLDER.test(cell) ? "—" : cell,
      );
      const label = cells[0];
      const detail = cells
        .slice(1)
        .filter((cell) => cell && cell !== "—")
        .join(" · ");
      if (!label || label === "—") {
        if (detail) out.push(`- ${detail}`);
        continue;
      }
      out.push(detail ? `- **${label}:** ${detail}` : `- **${label}**`);
    }
    if (lines[index + 1]?.trim()) out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}


export function stripQuestionEcho(value: string, message: string): string {
  const question = message
    .trim()
    .toLowerCase()
    .replace(/[?.!]+$/, "")
    .replace(/\s+/g, " ");
  if (question.length < 8) return value;
  const lines = value.split("\n");
  const index = lines.findIndex((line) => line.trim());
  if (index < 0) return value;
  const rawFirst = lines[index].trim();
  const isQuestion = rawFirst.endsWith("?");
  const isHeading = /^#+\s+/.test(rawFirst);
  if (!isQuestion && !isHeading) return value;
  const first = rawFirst
    .replace(/^#+\s*/, "")
    .replace(/[?.!]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (first.length < 8) return value;
  const matches = isQuestion
    ? first === question || first.includes(question) || question.includes(first)
    : first === question;
  if (!matches) return value;
  lines.splice(index, 1);
  while (index < lines.length && !lines[index].trim()) lines.splice(index, 1);
  return lines.join("\n").trim();
}

export function cleanAnswerText(
  raw: string,
  options: { userName?: string; skillId: string; shapeId: string },
): string {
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
  const reasoningOptions = {
    task: options.skillId,
    layout: options.shapeId,
  };
  const withoutReasoning = stripReasoningPreamble(text, reasoningOptions);
  if (withoutReasoning.trim()) {
    text = withoutReasoning;
  } else {
    const detection = looksLikeReasoning(text, reasoningOptions);
    if (detection.detected && detection.confidence >= 0.8) {
      // The whole draft was meta-commentary. Ship nothing rather than leak it.
      return "";
    }
  }
  text = removeMetaLines(stripThinkTags(text));
  text = stripHorizontalRules(text);
  text = fixTypos(text);
  text = removeTrailingDuplicateTitle(text);
  text = stripSourceSections(text);
  text = stripSourceListBlock(text);
  text = text
    .replace(/\n(?:\[\d+\]\s+[^\n]+\n?){2,}$/g, "")
    .trim();
  text = stripEmDashes(text);
  text = text.replace(/^\s*image\s*:\s*(?:https?:\/\/\S*)?\s*$/gim, "");
  text = stripPlaceholders(text, options.userName);
  text = normalizeLists(text);
  text = normalizeTableBlocks(text);
  text = normalizeHeadingLevels(text, options.skillId);
  text = stripTemplateLabels(text);
  text = stripFillerClosers(text);
  text = normalizeSpacing(text);
  text = dedupeParagraphs(text);
  text = dedupeBullets(text);
  text = removeTrailingDuplicateTitle(text);
  if (options.skillId !== "code") {
    text = stripRawUrls(text);
  }
  return text.trim();
}

const TEMPLATE_LABEL =
  /^(?:the\s+)?(?:lead|direct)\s+(?:answer|paragraph|response)|(?:lead|overview|format)\s*:|what\s+to\s+watch(?:\s+next)?|watch\s+next|points?\s+to\s+cover|key\s+points?\s+to\s+cover$/i;
const LIST_MARKER = /^(\s*)([-*+]|\d{1,2}[.)])\s+/;

function templateLabelOf(line: string): { label: string; rest: string } | null {
  const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line.trim());
  const bold = /^\*\*(.+?)\*\*\s*:?\s*(.*)$/.exec(line.trim());
  const plain = /^([A-Za-z'’][A-Za-z'’ -]{2,28}?)\s*:\s*(.*)$/.exec(line.trim());
  const candidates: { label: string; rest: string }[] = [];
  if (heading) candidates.push({ label: heading[1], rest: "" });
  if (bold) candidates.push({ label: bold[1], rest: bold[2] ?? "" });
  if (plain) candidates.push({ label: plain[1], rest: plain[2] ?? "" });
  for (const candidate of candidates) {
    if (TEMPLATE_LABEL.test(candidate.label.trim()) && candidate.label.length < 40) {
      return candidate;
    }
  }
  return null;
}

export function stripTemplateLabels(value: string): string {
  const lines = value.split("\n");
  const kept: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      kept.push(line);
      continue;
    }
    if (inFence) {
      kept.push(line);
      continue;
    }
    const marker = LIST_MARKER.exec(line);
    if (marker) {
      const labeled = templateLabelOf(line.slice(marker[0].length));
      if (labeled) {
        const rest = labeled.rest.trim();
        if (rest) kept.push(`${marker[1]}${marker[2]} ${rest}`);
        continue;
      }
      kept.push(line);
      continue;
    }
    const labeled = templateLabelOf(line);
    if (labeled) {
      const rest = labeled.rest.trim();
      if (rest) {
        kept.push(rest);
        continue;
      }
      // A bare label heading: drop the line, keep the content that follows.
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function contentTokens(value: string): Set<string> {
  const text = value
    .replace(LIST_MARKER, "")
    .replace(/\[\d{1,2}\]/g, " ")
    .replace(/[*_`#>]/g, " ")
    .toLowerCase();
  const tokens = text
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2);
  return new Set(tokens);
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function containment(left: Set<string>, right: Set<string>): number {
  if (left.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / left.size;
}

export function dedupeBullets(value: string): string {
  const lines = value.split("\n");
  const kept: string[] = [];
  let inFence = false;
  let listTokens: Set<string>[] = [];
  let leadTokens: Set<string> | null = null;

  const leadLineIndex = lines.findIndex(
    (line) => line.trim() && !LIST_MARKER.test(line) && !/^#{1,6}\s/.test(line),
  );
  if (leadLineIndex >= 0 && leadLineIndex < 12) {
    leadTokens = contentTokens(lines[leadLineIndex]);
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      listTokens = [];
      kept.push(line);
      continue;
    }
    if (inFence) {
      kept.push(line);
      continue;
    }
    if (!LIST_MARKER.test(line)) {
      if (line.trim()) listTokens = [];
      kept.push(line);
      continue;
    }
    const tokens = contentTokens(line);
    const isListStart = !LIST_MARKER.test(lines[index - 1] ?? "");
    if (isListStart) listTokens = [];
    const duplicate =
      tokens.size >= 5 &&
      (listTokens.some(
        (earlier) => jaccard(tokens, earlier) >= 0.62,
      ) ||
        (leadTokens !== null &&
          tokens.size >= 8 &&
          containment(tokens, leadTokens) >= 0.8));
    if (duplicate) {
      // A dropped bullet must not leave a stranded single-item list.
      const nextIsListItem = LIST_MARKER.test(lines[index + 1] ?? "");
      if (isListStart && !nextIsListItem) {
        kept.pop();
        while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
      }
      continue;
    }
    listTokens.push(tokens);
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function ensureSentence(value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

export function truncateAtSentence(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const cut = value.slice(0, maxChars);
  const last = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf("?"));
  if (last > maxChars * 0.5) return cut.slice(0, last + 1).trim();
  return `${cut.trimEnd()}...`;
}

export function normalizeTitle(value: string): string {
  return value
    .replace(/^#+\s*/, "")
    .replace(/^\*\*|\*\*$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}
