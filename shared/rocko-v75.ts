export const V75_SKILL_IDS = [
  "answer",
  "research",
  "fact-file",
  "compare",
  "plan",
  "write",
  "code",
  "transform",
] as const;

export type V75SkillId = (typeof V75_SKILL_IDS)[number];

export const V75_RENDERERS = [
  "markdown",
  "dossier",
  "matrix",
  "guide",
  "message",
  "writing",
] as const;

export type V75Renderer = (typeof V75_RENDERERS)[number];

export const V75_EVIDENCE_NEEDS = ["none", "web", "web+images"] as const;

export type V75EvidenceNeed = (typeof V75_EVIDENCE_NEEDS)[number];

export const V75_SKILL_LABELS: Record<V75SkillId, string> = {
  answer: "Answer",
  research: "Research",
  "fact-file": "Fact file",
  compare: "Compare",
  plan: "Plan",
  write: "Write",
  code: "Code",
  transform: "Transform",
};

export interface V75Presentation {
  skillId: V75SkillId;
  shapeId: string;
  shapeLabel: string;
  renderer: V75Renderer;
  label: string;
}

export function isV75SkillId(value: unknown): value is V75SkillId {
  return (
    typeof value === "string" &&
    (V75_SKILL_IDS as readonly string[]).includes(value)
  );
}

export function isV75Renderer(value: unknown): value is V75Renderer {
  return (
    typeof value === "string" &&
    (V75_RENDERERS as readonly string[]).includes(value)
  );
}

export interface ParsedFactFile {
  title: string;
  subtitle: string;
  heroImage: string | null;
  supportingImages: string[];
  facts: { label: string; value: string }[];
  sections: { title: string; body: string }[];
  updated: string | null;
  bodyMarkdown: string;
}

function cleanLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function cleanCell(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cleanCell(cell));
}

function parseFacts(lines: string[]): { label: string; value: string }[] {
  const facts: { label: string; value: string }[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.includes("|") || isTableDivider(line)) continue;
    const next = lines[index + 1];
    if (next && isTableDivider(next)) {
      const rows = lines.slice(index + 2);
      for (const row of rows) {
        if (!row.includes("|") || isTableDivider(row)) break;
        const cells = splitRow(row);
        if (cells.length < 2) continue;
        const label = cells[0];
        const value = cells.slice(1).filter(Boolean).join(" ");
        if (label && value) facts.push({ label, value });
      }
      break;
    }
  }
  if (facts.length === 0) {
    for (const line of lines) {
      const bullet = /^\s*[-*]\s+(?:\*\*)?([^:*]{2,48})(?:\*\*)?\s*:\s*(.+)$/.exec(line);
      if (!bullet) continue;
      const label = cleanCell(bullet[1]);
      const value = cleanCell(bullet[2]);
      if (label && value) facts.push({ label, value });
    }
  }
  return facts.slice(0, 7);
}

export function parseFactFileMarkdown(markdown: string): ParsedFactFile | null {
  const text = markdown.replace(/\r\n/g, "\n").trim();
  if (!text) return null;

  const images = [
    ...text.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g),
  ].map((match) => match[1]);
  const withoutImages = text
    .replace(/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/g, "")
    .replace(/\n{3,}/g, "\n\n");

  const lines = withoutImages.split("\n");
  let titleIndex = lines.findIndex((line) => /^#\s+\S/.test(line.trim()));
  let title = "";
  if (titleIndex >= 0) {
    title = cleanLine(lines[titleIndex].replace(/^#\s+/, ""));
  } else {
    titleIndex = lines.findIndex((line) => /^\*\*[^*]+\*\*\s*$/.test(line.trim()));
    if (titleIndex >= 0) {
      title = cleanLine(lines[titleIndex].replace(/\*\*/g, ""));
    }
  }

  let subtitle = "";
  for (let index = titleIndex + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith("|") || /^#{1,6}\s/.test(line)) continue;
    subtitle = cleanLine(line.replace(/^[>*_]+/, "").replace(/\*+$/, ""));
    break;
  }

  const facts = parseFacts(lines);
  const updatedMatch =
    /(?:^|\n)\s*(?:\*\*)?(?:last\s+updated|updated)(?:\*\*)?\s*:?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})/i.exec(
      withoutImages,
    );

  const sections: { title: string; body: string }[] = [];
  const sectionMatches = [...withoutImages.matchAll(/^#{2,4}\s+(.+)$/gm)];
  for (let index = 0; index < sectionMatches.length; index += 1) {
    const match = sectionMatches[index];
    const start = (match.index ?? 0) + match[0].length;
    const end =
      index + 1 < sectionMatches.length
        ? sectionMatches[index + 1].index ?? withoutImages.length
        : withoutImages.length;
    const body = withoutImages
      .slice(start, end)
      .replace(/^[ \t]*Last updated.*$/gim, "")
      .trim();
    sections.push({ title: cleanLine(match[1].replace(/\*\*/g, "")), body });
  }

  if (!title && facts.length === 0 && sections.length === 0) return null;

  return {
    title,
    subtitle,
    heroImage: images[0] ?? null,
    supportingImages: images.slice(1, 3),
    facts,
    sections,
    updated: updatedMatch?.[1] ?? null,
    bodyMarkdown: sections
      .map((section) => `## ${section.title}\n\n${section.body}`)
      .join("\n\n")
      .trim(),
  };
}
