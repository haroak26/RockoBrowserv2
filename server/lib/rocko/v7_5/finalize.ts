import { finalizeSkill } from "./skills";
import { getSkill } from "./skills";
import {
  cleanAnswerText,
  dedupeBullets,
  fixTypos,
  normalizeHeadingLevels,
  normalizeSpacing,
  normalizeTableBlocks,
  stripQuestionEcho,
  tableDominates,
  tableToBullets,
  wordCount,
} from "./text";
import type { V75Plan, V75Workspace } from "./types";

export function finalizeAnswer(input: {
  plan: V75Plan;
  workspace: V75Workspace;
  draft: string;
  userName?: string;
}): { text: string; changed: boolean } {
  const cleaned = cleanAnswerText(input.draft, {
    userName: input.userName,
    skillId: input.plan.skillId,
    shapeId: input.plan.shape.id,
  });
  const skill = getSkill(input.plan.skillId);
  if (!skill) return { text: cleaned, changed: cleaned !== input.draft.trim() };
  const finalized = skill.finalize(cleaned, input.workspace);
  let text = normalizeSpacing(finalized);
  text = fixTypos(text);
  text = normalizeTableBlocks(text);
  text = normalizeHeadingLevels(text, input.plan.skillId);
  if (!["fact-file", "write"].includes(input.plan.skillId)) {
    text = stripQuestionEcho(text, input.plan.message);
  }
  // A table that the writer produced mid-answer survives finalization: it
  // streamed as a table and replacing it with bullets would make it vanish.
  // Only a table that dominates the whole answer (the thin-answer failure
  // mode) is converted, matching the documented behavior.
  if (
    ["answer", "plan", "write", "research"].includes(input.plan.skillId) &&
    tableDominates(text)
  ) {
    text = tableToBullets(text);
  }
  text = dedupeBullets(text);
  text = normalizeSpacing(text);
  if (
    input.plan.skillId === "answer" &&
    input.plan.shape.id === "direct" &&
    wordCount(text) < 220
  ) {
    text = text
      .replace(/^\s*#{2,6}\s+.*(?:\n|$)/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  // A decision-approved hero image leads non-dossier answers so the user
  // sees the subject, never just text. Fact files place it themselves.
  if (
    input.plan.evidenceNeed === "web+images" &&
    input.plan.skillId !== "fact-file" &&
    input.workspace.heroImage &&
    !text.startsWith("![]") &&
    !text.startsWith("#")
  ) {
    const alt = (input.workspace.entity || input.plan.message)
      .replace(/[[\]()]/g, "")
      .trim()
      .slice(0, 80);
    text = `![${alt}](${input.workspace.heroImage})\n\n${text}`;
  }
  return { text, changed: text !== input.draft.trim() };
}
