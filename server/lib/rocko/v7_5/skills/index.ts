import type { V75Presentation, V75SkillId } from "@shared/rocko-v75";
import type {
  PrepareInput,
  RockoSkill,
  V75Check,
  V75EvidenceNeed,
  V75Shape,
  V75SkillManifest,
  V75Workspace,
} from "../types";
import { answerSkill } from "./answer";
import { researchSkill } from "./research";
import { factFileSkill } from "./fact-file";
import { compareSkill } from "./compare";
import { planSkill } from "./plan";
import { writeSkill } from "./write";
import { codeSkill } from "./code";
import { transformSkill } from "./transform";

export const SKILLS: RockoSkill[] = [
  answerSkill,
  researchSkill,
  factFileSkill,
  compareSkill,
  planSkill,
  writeSkill,
  codeSkill,
  transformSkill,
];

const SKILL_BY_ID = new Map(SKILLS.map((skill) => [skill.manifest.id, skill]));

export function getSkill(id: V75SkillId): RockoSkill | null {
  return SKILL_BY_ID.get(id) ?? null;
}

export function skillManifests(): V75SkillManifest[] {
  return SKILLS.map((skill) => skill.manifest);
}

export function shapeFor(skill: RockoSkill, shapeId: string): V75Shape {
  return (
    skill.manifest.shapes.find((shape) => shape.id === shapeId) ?? 
    skill.manifest.shapes.find((shape) => shape.id === skill.manifest.defaultShape) ??
    skill.manifest.shapes[0]
  );
}

export function normalizeEvidenceNeed(
  skill: RockoSkill,
  requested: string | null,
): V75EvidenceNeed {
  const value =
    requested === "web_images" || requested === "web+images"
      ? "web+images"
      : requested === "web"
        ? "web"
        : requested === "none"
          ? "none"
          : null;
  if (!value) return skill.manifest.defaultEvidence;
  if (skill.manifest.evidence !== "none" && value === "none") {
    return skill.manifest.defaultEvidence;
  }
  if (value === "web+images" && skill.manifest.evidence === "none") {
    return skill.manifest.defaultEvidence;
  }
  if (value === "web" && skill.manifest.evidence === "none") return "none";
  return value;
}

export function presentationFor(
  skill: RockoSkill,
  shape: V75Shape,
): V75Presentation {
  return {
    skillId: skill.manifest.id,
    shapeId: shape.id,
    shapeLabel: shape.label,
    renderer: shape.renderer,
    label: `${skill.manifest.label} · ${shape.label}`,
  };
}

export async function prepareSkill(
  skill: RockoSkill,
  input: PrepareInput,
): Promise<V75Workspace> {
  return skill.prepare(input);
}

export function finalizeSkill(
  skill: RockoSkill,
  draft: string,
  workspace: V75Workspace,
): string {
  return skill.finalize(draft, workspace);
}

export function checkSkill(
  skill: RockoSkill,
  draft: string,
  workspace: V75Workspace,
): V75Check[] {
  return skill.checks(draft, workspace);
}

export { answerSkill, researchSkill, factFileSkill, compareSkill, planSkill, writeSkill, codeSkill, transformSkill };
