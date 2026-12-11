import { parseFactFileMarkdown } from "@shared/rocko-v75";
import { extractBriefJson } from "../../brief-model";
import type { RockoSkill, V75Check, V75Workspace } from "../../types";
import {
  commonChecks,
  constraintsBlock,
  createWorkspace,
  entityFromMessage,
  evidencePoints,
  factLines,
  tokenSupported,
} from "../shared";

const SECTIONS: Record<string, string[]> = {
  snapshot: ["Why it matters", "Background", "Key numbers"],
  timeline: ["Timeline", "Why it matters", "Key facts"],
  numbers: ["Key numbers", "Why it matters", "Background"],
  qa: ["Common questions", "Why it matters", "Key facts"],
};

const INSTRUCTIONS: Record<string, string> = {
  snapshot:
    "Write a one-line identity, then Why it matters, Background and Key numbers.",
  timeline:
    "Write a one-line identity, then a dated timeline of 5-7 events, then Why it matters and a short Key facts section.",
  numbers:
    "Write a one-line identity, then Key numbers, Why it matters and Background. Make every number accurate and dated.",
  qa: "Write a one-line identity, then 4-6 common questions with short answers under Common questions, then Why it matters and Key facts.",
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function sentenceSupports(
  evidence: string,
  word: RegExp,
  token: string | null,
): boolean {
  return evidence
    .split(/(?<=[.!?])\s+/)
    .some(
      (sentence) =>
        word.test(sentence) &&
        (token === null || sentence.toLowerCase().includes(token.toLowerCase())),
    );
}

function saneFact(
  fact: { label: string; value: string },
  evidence: string,
): boolean {
  const label = fact.label.toLowerCase().trim();
  const value = fact.value.trim();
  if (/^(?:headquarters|hq)$/.test(label)) return false;
  if (/affair|allegation|scandal|lawsuit|controvers|stock|resign|manages? around|direct reports|skips? .*meetings/i.test(`${label} ${value}`)) {
    return false;
  }
  if (/^(?:founded|co-founded)$/.test(label)) {
    const year = /(?:19|20)\d{2}/.exec(value)?.[0];
    if (!year) return false;
    return sentenceSupports(evidence, /found/i, year);
  }
  if (/^born$/.test(label)) {
    const year = /(?:19|20)\d{2}/.exec(value)?.[0];
    if (year) return sentenceSupports(evidence, /born/i, year);
  }
  if (/^employees$/.test(label) && !/\d/.test(value)) return false;
  return true;
}

function groundedFact(value: string, evidence: string): boolean {
  const clean = value.replace(/\[\d{1,2}\]/g, "").trim();
  if (!clean) return false;
  if (/\d/.test(clean)) return tokenSupported(clean, evidence);
  const proper = [...clean.matchAll(/\b[A-Z][A-Za-z0-9&.'-]{2,}\b/g)].map(
    (match) => match[0].toLowerCase(),
  );
  if (proper.length < 2) return true;
  const haystack = evidence.toLowerCase();
  return proper.some((token) => haystack.includes(token));
}

export const factFileSkill: RockoSkill = {
  manifest: {
    id: "fact-file",
    label: "Fact file",
    description:
      "A structured profile of a person, place, organisation, event or product with an image, key facts and short sections.",
    when: [
      "The user asks for a fact file, profile, biography, overview or history of a specific entity.",
      "The request names a person, place, company, product or event and asks what it is known for.",
    ],
    evidence: "web+images",
    defaultEvidence: "web+images",
    defaultShape: "snapshot",
    shapes: [
      {
        id: "snapshot",
        label: "Snapshot",
        when: "A crisp profile with facts and context.",
        renderer: "dossier",
        deliverable: "document",
        length: [300, 500],
      },
      {
        id: "timeline",
        label: "Timeline",
        when: "The entity has a history or a sequence of events.",
        renderer: "dossier",
        deliverable: "document",
        length: [300, 550],
      },
      {
        id: "numbers",
        label: "Numbers",
        when: "Figures, size, revenue or performance are the point.",
        renderer: "dossier",
        deliverable: "document",
        length: [300, 500],
      },
      {
        id: "qa",
        label: "Q&A",
        when: "The obvious questions are more useful than a biography.",
        renderer: "dossier",
        deliverable: "document",
        length: [300, 550],
      },
    ],
  },

  async prepare(input) {
    const workspace = createWorkspace(input);
    workspace.entity = entityFromMessage(input.message) || input.message.slice(0, 80);
    const evidenceText = [
      ...input.evidence.sources.map((source) => `${source.title} ${source.excerpt}`),
      ...input.evidence.pages.map((page) => `${page.title} ${page.text}`),
    ].join("\n");
    if (evidenceText.trim()) {
      const payload = await extractBriefJson({
        system: [
          "You extract a fact-file brief from web evidence for a smaller writer.",
          "Return only JSON with an identity sentence and 5 to 7 key facts.",
          "Prefer stable facts: role, born, founded, headquarters, industry, known for, employees and products.",
          "For each assigned section, give one short sentence that is directly supported by the evidence. Do not infer ages, family links, timelines or causes.",
          "Exclude allegations, private-life gossip, stock-price moves, legal disputes and any role change unless the evidence states it directly and prominently.",
          "Do not invent facts. Keep labels short.",
          'Shape: {"identity":"...","facts":[{"label":"Role","value":"..."}],"sections":{"Why it matters":"one short sentence","Background":"one short sentence","Key numbers":"one short sentence"}}',
        ].join(" "),
        user: [
          `Entity: ${workspace.entity}`,
          `User request: ${input.message.slice(0, 2_000)}`,
          "Evidence:",
          input.evidence.notes.slice(0, 3_500),
        ].join("\n\n"),
        signal: input.signal,
        onUsage: input.onUsage,
        onModelCall: input.onModelCall,
        log: input.log,
      });
      input.log(
        `fact-file brief=${payload ? JSON.stringify(payload).slice(0, 700) : "null"}`,
      );
      const rawFacts = Array.isArray(payload?.facts) ? payload.facts : [];
      workspace.facts = rawFacts
        .filter(
          (fact): fact is { label: string; value: string } =>
            Boolean(
              fact &&
                typeof fact === "object" &&
                typeof (fact as { label?: unknown }).label === "string" &&
                typeof (fact as { value?: unknown }).value === "string",
            ),
        )
        .map((fact) => ({
          label: fact.label.replace(/^[-*\d.\s]+/, "").trim().slice(0, 48),
          value: fact.value.trim().slice(0, 180),
        }))
        .filter((fact) => saneFact(fact, evidenceText))
        .filter((fact) => groundedFact(fact.value, evidenceText))
        .map((fact) => ({
          ...fact,
          value: fact.value
            .replace(new RegExp(`^${fact.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\s*:?\s*`, "i"), "")
            .trim(),
        }))
        .slice(0, 7);
      const identity =
        typeof payload?.identity === "string" ? payload.identity.trim() : "";
      if (identity) workspace.points = [identity];
      const sections =
        payload?.sections && typeof payload.sections === "object"
          ? (payload.sections as Record<string, unknown>)
          : {};
      workspace.notes = Object.entries(sections)
        .filter((entry): entry is [string, string] => typeof entry[1] === "string")
        .map(([title, body]) => `${title}: ${body}`)
        .slice(0, 4);
      input.log(
        `fact-file facts=${workspace.facts.length} evidence=${input.evidence.sources.length}`,
      );
    }
    workspace.points = workspace.points.length > 0 ? workspace.points : evidencePoints(input, 3);
    return workspace;
  },

  brief(workspace: V75Workspace) {
    const shape = workspace.plan.shape.id;
    const sections = SECTIONS[shape] ?? SECTIONS.snapshot;
    return [
      `Write a ${workspace.plan.shape.label.toLowerCase()} fact file about ${workspace.entity}.`,
      `${INSTRUCTIONS[shape] ?? INSTRUCTIONS.snapshot}`,
      `Sections in order: ${sections.join(", ")}.`,
      "Start with an H1 containing only the entity name, then one identity line without a label.",
      workspace.facts.length > 0
        ? `Use these facts exactly and do not contradict them:\n${factLines(workspace)}`
        : "",
      "Do not invent ages, family relationships, co-founders, timelines or causes unless the evidence states them directly.",
      workspace.notes.length > 0
        ? `Section notes from the evidence:\n${workspace.notes.join("\n")}`
        : "",
      `After the identity line, write all of these sections with their exact headings: ${sections.join(
        ", ",
      )}. Write 2-4 sentences under each heading. Do not stop after the identity line.`,
      "Do not write image markdown. The hero image is placed automatically.",
      "Do not write a key facts table or any other table. It is placed automatically.",
      "Do not repeat the key facts table values in the sections. Add context, history or change instead.",
      "Cite facts with [n] only. Do not add a Sources section.",
      "Do not write a Last updated line. It is added automatically.",
      constraintsBlock(workspace),
    ].join("\n");
  },

  finalize(draft, workspace) {
    const cleanDraft = draft
      .split("\n")
      .filter(
        (line) =>
          !/\b(?:affair|allegation|scandal|lawsuit|controvers|resigned|stock movement)\b/i.test(
            line,
          ),
      )
      .join("\n")
      .replace(/\n{3,}/g, "\n\n");
    const parsed = parseFactFileMarkdown(cleanDraft);
    const title =
      parsed?.title?.trim() ||
      workspace.entity.trim() ||
      "Fact file";
    const subtitle = (
      parsed?.subtitle?.trim() ||
      workspace.points[0]?.trim() ||
      ""
    )
      .replace(/^\*{0,2}(?:one[- ]line\s+)?identity\*{0,2}\s*:?\s*/i, "")
      .replace(/^\*+\s*|\s*\*+$/g, "")
      .trim();
    const facts = workspace.facts.length > 0 ? workspace.facts : parsed?.facts ?? [];
    const hero = workspace.heroImage ?? parsed?.heroImage ?? null;
    const sectionList = SECTIONS[workspace.plan.shape.id] ?? SECTIONS.snapshot;
    const byTitle = new Map(
      (parsed?.sections ?? []).map((section) => [
        section.title.toLowerCase(),
        section,
      ]),
    );
    const noteMap = new Map(
      workspace.notes
        .map((note) => {
          const index = note.indexOf(":");
          if (index <= 0) return null;
          return [
            note.slice(0, index).trim().toLowerCase(),
            note.slice(index + 1).trim(),
          ] as [string, string];
        })
        .filter((entry): entry is [string, string] => Boolean(entry?.[1])),
    );
    const sections = sectionList
      .map((sectionTitle) => {
        const matched = byTitle.get(sectionTitle.toLowerCase());
        if (matched?.body.trim()) return matched;
        const note = noteMap.get(sectionTitle.toLowerCase());
        if (note) return { title: sectionTitle, body: note };
        return null;
      })
      .filter((section): section is { title: string; body: string } => Boolean(section));
    for (const section of parsed?.sections ?? []) {
      if (!sections.some((entry) => entry.title.toLowerCase() === section.title.toLowerCase())) {
        sections.push(section);
      }
    }

    const lines: string[] = [];
    if (hero) lines.push(`![${title}](${hero})`, "");
    lines.push(`# ${title}`, "");
    if (subtitle) lines.push(subtitle, "");
    if (facts.length > 0) {
      lines.push("| Fact | Detail |", "| --- | --- |");
      for (const fact of facts.slice(0, 7)) {
        lines.push(`| ${fact.label} | ${fact.value} |`);
      }
      lines.push("");
    }
    for (const section of sections) {
      lines.push(`## ${section.title}`, "", section.body.trim(), "");
    }
    lines.push(`Last updated: ${today()}`);
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  },

  checks(draft, workspace) {
    const parsed = parseFactFileMarkdown(draft);
    const checks: V75Check[] = commonChecks(draft, {
      minWords: 180,
      maxWords: workspace.plan.shape.length[1] + 160,
    });
    checks.push({
      id: "template_hero",
      label: "Hero image",
      status: parsed?.heroImage ? "pass" : workspace.heroImage ? "warn" : "skip",
      detail: parsed?.heroImage
        ? undefined
        : "No image evidence was available.",
    });
    checks.push({
      id: "template_title",
      label: "Entity title",
      status: parsed?.title ? "pass" : "fail",
      detail: parsed?.title ? undefined : "The fact file has no title.",
    });
    checks.push({
      id: "template_facts",
      label: "Key facts",
      status:
        parsed && parsed.facts.length >= 5 && parsed.facts.length <= 7
          ? "pass"
          : parsed && parsed.facts.length >= 3
            ? "warn"
            : "fail",
      detail: parsed
        ? `${parsed.facts.length} key facts.`
        : "The fact file has no key facts.",
    });
    checks.push({
      id: "template_sections",
      label: "Fact-file sections",
      status:
        parsed && parsed.sections.length >= 2
          ? "pass"
          : parsed && parsed.sections.length === 1
            ? "warn"
            : "fail",
      detail:
        parsed && parsed.sections.length > 0
          ? `${parsed.sections.length} sections.`
          : "Write the assigned sections after the identity line.",
    });
    checks.push({
      id: "template_updated",
      label: "Last updated",
      status: parsed?.updated ? "pass" : "warn",
      detail: parsed?.updated ? undefined : "Add a Last updated line.",
    });
    return checks;
  },
};
