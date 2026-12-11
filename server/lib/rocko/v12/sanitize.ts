/**
 * Final-answer hygiene for the task engine. The writer receives stage goals,
 * findings and commentary as context; a weak round can echo those artifacts
 * into the answer. This pass removes the leaked scaffolding without touching
 * the user's actual content.
 */
import { stripEmDashes } from "../shared/text";

export interface FinalAnswerSanitizeInput {
  goals: string[];
  commentary: string[];
}

const INTERNAL_HEADING =
  /^(?:#{1,6}\s*)?(?:\*\*|__)?(?:current task|comparison axes|comparison matrix|evidence matrix|dependency findings|context ledger|known facts|still open|entities to keep|task plan|stage findings)(?:\*\*|__)?\b/i;
const STAGE_LABEL = /^(?:task|step|stage)\s+(?:t?\d+)\s*[:·-]/i;
const NEXT_STEP = /^(?:next|now),?\s+i(?:'ll| will)\b/i;
const PROCESS_LEAD =
  /^(?:here(?:'s| is) (?:the|my) (?:comparison|findings|analysis|research)|the latest releases are|i(?:'ve| have) gathered|i found)\b/i;

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/^[\s#>*_`-]+/, "")
    .replace(/[\s*_`]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeFinalAnswer(
  text: string,
  input: FinalAnswerSanitizeInput,
): string {
  let output = String(text || "");
  if (!output.trim()) return output;

  const comments = [...new Set(input.commentary.map((entry) => entry.trim()))]
    .filter((entry) => entry.length >= 40)
    .sort((left, right) => right.length - left.length);
  for (const comment of comments) {
    if (output.includes(comment)) {
      output = output.replace(comment, "");
    }
  }

  const leakedIndex = output.search(/\bsee (?:leaked|internal) reasoning\b/i);
  if (leakedIndex >= 0) {
    output = output.slice(0, leakedIndex).replace(/[([\s]+$/g, "").trimEnd();
  }

  const goalTexts = input.goals
    .map((goal) => goal.replace(/[.]+$/, "").trim())
    .filter((goal) => goal.length >= 12);

  const kept: string[] = [];
  let droppingTable = false;
  for (const line of output.split("\n")) {
    const raw = line.trim();
    if (!raw) {
      if (!droppingTable) kept.push(line);
      continue;
    }
    const value = normalize(raw);
    const internalHeading =
      INTERNAL_HEADING.test(raw) || INTERNAL_HEADING.test(value);
    const evidenceTable = /^\|.*\baxis\b.*\bevidence\b.*\|$/i.test(raw);
    if (internalHeading || evidenceTable) {
      droppingTable = true;
      continue;
    }
    if (droppingTable) {
      if (/^\|/.test(raw)) continue;
      droppingTable = false;
    }
    if (STAGE_LABEL.test(value)) continue;
    if (NEXT_STEP.test(value)) continue;
    if (PROCESS_LEAD.test(value)) continue;
    if (goalTexts.some((goal) => value === normalize(goal))) continue;
    kept.push(line);
  }
  output = kept.join("\n");

  for (const goal of goalTexts) {
    const pattern = new RegExp(
      `^\\s*(?:#{1,6}\\s*)?${goal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`,
      "gim",
    );
    output = output.replace(pattern, "");
  }

  return stripEmDashes(output).replace(/\n{3,}/g, "\n\n").trim();
}
