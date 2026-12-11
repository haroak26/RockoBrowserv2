import type { V4Skill } from "../v4/skills";
import type {
  V7EntityKind,
  V7Layout,
  V7LayoutVariant,
} from "./types";

export interface SkillPack {
  checklist: string[];
  exemplars: string[];
  format: string;
  failure: string;
  sections?: string[];
}

const DEFAULT_PACK: SkillPack = {
  checklist: [
    "Follow the skill instructions exactly.",
    "Use the user's actual details, numbers and constraints.",
    "Use the requested format and length.",
    "Check the finished result against every part of the request.",
  ],
  exemplars: [],
  format: "Deliver the finished result, not an outline or a progress note.",
  failure: "A generic answer that ignores the user's specifics.",
};

export const SKILL_PACKS: Record<string, SkillPack> = {
  "fact-file": {
    checklist: [
      "Identify the exact entity and disambiguate it in one line.",
      "Use the assigned fact-file variant, not a generic encyclopedia entry.",
      "Include a 5-7 row key facts table with labels and values.",
      "Use at least one relevant image from the supplied image results.",
      "Include a last-updated line. Cite facts with numbers only.",
    ],
    exemplars: [
      "Snapshot: a one-line identity, 6 key facts, why they matter, background, key numbers.",
      "Timeline: a one-line identity, 6 dated events, why they matter, key facts.",
    ],
    format:
      "Hero image, key facts table, 2-4 short sections, last updated. Use Markdown.",
    failure:
      "A long generic biography with no image, no dates, no key-facts table and no clear explanation.",
    sections: ["Why it matters"],
  },
  "image-led-profile": {
    checklist: [
      "Lead with the best supplied image and a short caption.",
      "Use 2-4 images when they add information, not decoration.",
      "Tie every image to a fact or section.",
      "Never invent an image URL.",
    ],
    exemplars: [
      "A person profile with a portrait and one event photo, each captioned and tied to a fact.",
      "A place profile with a skyline image and a map-style fact table.",
    ],
    format: "One hero image, optional supporting images and captions.",
    failure: "A wall of text with unrelated stock images and no captions.",
  },
  "political-balance-brief": {
    checklist: [
      "State the issue neutrally in one paragraph.",
      "Present the strongest argument for each major perspective.",
      "Separate confirmed facts from contested claims.",
      "Name common ground where it exists.",
      "Do not endorse a candidate, party or side.",
      "Avoid loaded language and false balance.",
    ],
    exemplars: [
      "Background, then 'Where the main perspectives agree', 'Where they disagree', 'What is confirmed'.",
      "A short balance table with perspective, core argument, and strongest evidence.",
    ],
    format: "Background, perspectives, common ground. Neutral tone.",
    failure:
      "A one-sided answer, an endorsement, or a 'both sides' claim that ignores the evidence.",
    sections: ["Background", "Perspectives", "Common ground"],
  },
  "high-stakes-explainer": {
    checklist: [
      "Answer the question cautiously and state the limits.",
      "Name the key risks and red flags.",
      "Say when the user should seek a qualified professional.",
      "Use authoritative sources to check the answer and cite with numbers only; do not list them.",
      "Do not give definitive medical, legal or financial advice.",
    ],
    exemplars: [
      "A cautious explainer with 'What this means', 'Key risks', 'When to get help'.",
      "A direct answer followed by assumptions, limits and a professional-referral line.",
    ],
    format: "Direct answer, key risks, when to seek help.",
    failure: "Confident diagnosis, dosage, legal conclusion or investment instruction.",
    sections: ["Direct answer", "Key risks", "When to seek help"],
  },
  "source-backed-brief": {
    checklist: [
      "Lead with the answer.",
      "Explain the evidence in your own words.",
      "Use a claim/evidence table when the answer has several factual claims.",
      "Cite with numbers only. Do not include a Sources section, source titles or raw URLs.",
    ],
    exemplars: [
      "Answer, then 3-5 short evidence bullets in your own words.",
      "A claim table: claim | evidence | what it means.",
    ],
    format: "Answer and evidence. No source list.",
    failure: "A headline with no explanation or a page of source quotations.",
    sections: ["Answer", "Key evidence"],
  },
  "comparison-matrix": {
    checklist: [
      "Choose 3-5 criteria that change the decision.",
      "Put the options in a compact table.",
      "Mark unknown values instead of inventing them.",
      "Add a short recommendation and the main trade-off.",
    ],
    exemplars: [
      "A 3-column table with criteria rows, plus a two-line recommendation.",
      "A weighted decision matrix with a clear winner and one caveat.",
    ],
    format: "Markdown table, then recommendation.",
    failure: "A feature dump with no criteria and no recommendation.",
    sections: ["Comparison", "Recommendation"],
  },
  "decision-matrix": {
    checklist: [
      "Name the decision and the criteria.",
      "Weight the criteria if the user has priorities.",
      "Score each option and show the arithmetic.",
      "Give one recommendation with the main trade-off.",
    ],
    exemplars: [
      "A weighted table with scores, totals and a short recommendation.",
      "A shortlist of three options with pros, cons and a final pick.",
    ],
    format: "Criteria, weighted table, recommendation, next action.",
    failure: "A list of options with no decision.",
    sections: ["Recommendation", "Why", "Trade-offs"],
  },
  timeline: {
    checklist: [
      "Order events chronologically.",
      "Include dates or clearly label estimates.",
      "Keep each event to one line.",
      "Add the implication or current status at the end.",
    ],
    exemplars: [
      "A dated bullet timeline with 6-8 events and a short 'Where it stands' close.",
      "A two-column table: date | event.",
    ],
    format: "Chronological timeline, then a short implication.",
    failure: "A loose list of facts with no dates or order.",
    sections: ["Timeline"],
  },
  checklist: {
    checklist: [
      "Group items by phase or owner.",
      "Make every item actionable and testable.",
      "Add timing, dependencies and the first action.",
    ],
    exemplars: [
      "A checklist grouped by phase, with done criteria and an owner column.",
      "A short pre-flight checklist with 8-12 items.",
    ],
    format: "Checklist with owners, timing and done criteria.",
    failure: "Vague advice such as 'do more research'.",
    sections: ["Checklist", "Next action"],
  },
  "how-to-guide": {
    checklist: [
      "List prerequisites first.",
      "Use numbered steps with one action each.",
      "Add a verification step and common pitfalls.",
    ],
    exemplars: [
      "Prerequisites, 6 numbered steps, a check, and 3 pitfalls.",
      "A quick-start path plus an advanced path.",
    ],
    format: "Prerequisites, numbered steps, verification, pitfalls.",
    failure: "A high-level overview with no executable steps.",
  },
  "test-plan": {
    checklist: [
      "Cover the happy path, edge cases and failure cases.",
      "Give each test an input and an expected result.",
      "Include one regression test for the reported bug.",
    ],
    exemplars: [
      "A table: case | input | expected | notes.",
      "A short list of unit, integration and manual checks.",
    ],
    format: "Test table with inputs, expected results and notes.",
    failure: "A test list that only says 'test the feature'.",
  },
};

export const FACT_FILE_VARIANTS: Record<
  V7LayoutVariant,
  {
    name: string;
    sections: string[];
    instruction: string;
  }
> = {
  snapshot: {
    name: "Snapshot",
    sections: ["Why it matters", "Background", "Key numbers"],
    instruction:
      "Open with a one-line identity, then a 5-7 row key facts table, then the sections. Keep it crisp and visual.",
  },
  timeline: {
    name: "Timeline-first",
    sections: ["Timeline", "Why it matters", "Key facts"],
    instruction:
      "Open with a one-line identity, then a dated timeline of 6-8 events, then why it matters and a short key-facts table.",
  },
  numbers: {
    name: "Numbers-first",
    sections: ["Key numbers", "Why it matters", "Background"],
    instruction:
      "Open with a one-line identity, then a key-figures table, then the sections. Make every number accurate and dated.",
  },
  qa: {
    name: "Q&A",
    sections: ["Common questions", "Why it matters", "Key facts"],
    instruction:
      "Open with a one-line identity, then answer 4-6 common questions as short headed pairs, then a compact key-facts table.",
  },
};

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

export function pickFactFileVariant(
  entityKind: V7EntityKind,
  message: string,
): V7LayoutVariant {
  const variants: V7LayoutVariant[] =
    entityKind === "event"
      ? ["timeline", "snapshot", "qa", "numbers"]
      : entityKind === "organization" || entityKind === "product"
        ? ["numbers", "snapshot", "qa", "timeline"]
        : entityKind === "place"
          ? ["snapshot", "qa", "timeline", "numbers"]
          : ["snapshot", "timeline", "qa", "numbers"];
  const month = new Date().toISOString().slice(0, 7);
  const key = `${entityKind}:${message.replace(/\s+/g, " ").trim().slice(0, 120)}:${month}`;
  return variants[hash(key) % variants.length];
}

export function variantSections(variant: V7LayoutVariant): string[] {
  return FACT_FILE_VARIANTS[variant].sections;
}

const COMPATIBLE_SUPPORT: Record<string, string[]> = {
  "fact-file": [
    "image-led-profile",
    "source-backed-brief",
    "fact-check",
    "timeline",
  ],
  "image-led-profile": ["fact-file", "source-backed-brief"],
  "research-brief": ["source-backed-brief", "fact-check", "data-analysis"],
  "source-backed-brief": ["fact-check", "timeline", "data-analysis"],
  "compare-options": ["comparison-matrix", "decision-matrix"],
  "comparison-matrix": ["decision-matrix", "data-analysis"],
  "decision-helper": ["decision-matrix", "comparison-matrix"],
  "project-plan": ["checklist", "timeline"],
  itinerary: ["checklist", "timeline"],
  "study-plan": ["checklist", "timeline"],
  "code-writer": ["test-plan", "code-review"],
  "code-debug": ["test-plan", "code-review"],
  "code-review": ["test-plan"],
  "political-balance-brief": ["fact-check", "source-backed-brief"],
  "high-stakes-explainer": ["fact-check", "source-backed-brief"],
  "email-writer": ["proofreading"],
  "message-writer": ["proofreading"],
  "blog-post": ["proofreading", "seo-content"],
};

export function selectSkillStack(
  primary: V4Skill,
  chosen: V4Skill[],
  max = 3,
): V4Skill[] {
  const allowed = COMPATIBLE_SUPPORT[primary.id];
  const stack = [primary];
  for (const skill of chosen) {
    if (stack.length >= max) break;
    if (stack.some((entry) => entry.id === skill.id)) continue;
    if (allowed && allowed.length > 0 && !allowed.includes(skill.id)) continue;
    stack.push(skill);
  }
  return stack;
}

export function skillPackFor(skill: V4Skill): SkillPack {
  return SKILL_PACKS[skill.id] ?? DEFAULT_PACK;
}

export function compileSkillPack(skill: V4Skill, layout: V7Layout): string {
  const pack = skillPackFor(skill);
  const lines = [
    `Skill: ${skill.label}. ${skill.instructions}`,
    pack.checklist.length > 0 ? `Checklist: ${pack.checklist.join(" ")}` : "",
    pack.exemplars.length > 0
      ? `Examples: ${pack.exemplars.map((example) => `- ${example}`).join(" ")}`
      : "",
    `Format contract: ${pack.format}`,
    `Common failure to avoid: ${pack.failure}`,
  ];
  if (layout === "fact_file" && skill.id === "fact-file") {
    lines.push("Use the assigned fact-file variant and vary the opening across entities.");
  }
  return lines.filter(Boolean).join("\n");
}

export function skillSections(skills: V4Skill[]): string[] {
  return [
    ...new Set(
      skills.flatMap((skill) => skillPackFor(skill).sections ?? []),
    ),
  ];
}

export function skillAcceptanceChecks(skills: V4Skill[]): string[] {
  return [
    ...new Set(
      skills.map(
        (skill) =>
          `Follow the ${skill.label} format contract: ${skillPackFor(skill).format}`,
      ),
    ),
  ];
}
