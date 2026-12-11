import type { PipelineContext } from "../shared/types";
import { v75PlanTimeoutMs } from "./config";
import { decide, readChoice, readConfidence, readNoul } from "./decision";
import { addUsage } from "./model";
import {
  defaultShapeFor,
  detectSignals,
  isFastPath,
  parseConstraints,
  shortlistSkill,
  signalSummary,
  type V75Signals,
} from "./signals";
import {
  getSkill,
  normalizeEvidenceNeed,
  presentationFor,
  shapeFor,
  skillManifests,
} from "./skills";
import type {
  V75EvidenceNeed,
  V75Plan,
  V75SkillId,
} from "./types";

function skillCriteria(): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const manifest of skillManifests()) {
    criteria[manifest.id] = `${manifest.label}: ${manifest.description}`;
  }
  return criteria;
}

function shapeCriteria(): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const manifest of skillManifests()) {
    for (const shape of manifest.shapes) {
      criteria[shape.id] = `${manifest.label} · ${shape.label}`;
    }
  }
  return criteria;
}

function allShapeIds(): string[] {
  return skillManifests().flatMap((manifest) =>
    manifest.shapes.map((shape) => shape.id),
  );
}

export async function planV75(input: {
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  attachments: { id: string; name: string; type: string; kind: "image" | "file"; text?: string }[];
  ctx: PipelineContext;
  signals?: V75Signals;
  fast?: boolean;
}): Promise<V75Plan> {
  const startedAt = Date.now();
  const signals = input.signals ?? detectSignals(input.message, input.history);
  const constraints = parseConstraints(input.message);
  const fast =
    input.fast ??
    isFastPath({
      message: input.message,
      signals,
      attachmentCount: input.attachments.length,
    });

  const build = (inputPlan: {
    skillId: V75SkillId;
    shapeId: string | null;
    evidence: string | null;
    wantsImages: boolean;
    lowValue: boolean;
    source: "d1" | "fallback";
    confidence: number;
  }): V75Plan => {
    const skill = getSkill(inputPlan.skillId) ?? getSkill("answer")!;
    const shape = shapeFor(skill, inputPlan.shapeId ?? skill.manifest.defaultShape);
    const evidenceNeed = inputPlan.wantsImages
      ? "web+images"
      : normalizeEvidenceNeed(skill, inputPlan.evidence);
    return {
      message: input.message,
      skillId: skill.manifest.id,
      skill: skill.manifest,
      shape,
      evidenceNeed,
      presentation: presentationFor(skill, shape),
      constraints,
      signals,
      source: inputPlan.source,
      confidence: inputPlan.confidence,
      latencyMs: Date.now() - startedAt,
      fastPath: fast,
      lowValue: inputPlan.lowValue,
    };
  };

  if (fast) {
    return build({
      skillId: "answer",
      shapeId: "direct",
      evidence: "none",
      wantsImages: false,
      lowValue: false,
      source: "fallback",
      confidence: 0.86,
    });
  }

  const result = await decide({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      conversation: input.history.slice(-4).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 500),
      })),
      signals: signalSummary(signals),
      constraints,
      attachments: input.attachments.map((attachment) => ({
        name: attachment.name,
        kind: attachment.kind,
        type: attachment.type,
        preview: attachment.text?.slice(0, 600) ?? null,
      })),
      skills: skillManifests().map((manifest) => ({
        id: manifest.id,
        label: manifest.label,
        description: manifest.description,
        shapes: manifest.shapes.map((shape) => `${shape.id}: ${shape.label}`),
      })),
    },
    questions: {
      skill: {
        type: "choice",
        instructions:
          "Choose the one skill that best fits the request. Choose answer when no specialist method is needed. Never choose more than one skill.",
        criteria: skillCriteria(),
      },
      shape: {
        type: "choice",
        instructions:
          "Choose the shape for the skill you chose. Only choose a shape that belongs to that skill.",
        criteria: shapeCriteria(),
      },
      evidence: {
        type: "choice",
        instructions:
          "Does this answer need live evidence? Choose web for current or externally verifiable facts, web_images when images are essential, and none when durable knowledge is enough.",
        criteria: {
          none: "No live sources are needed.",
          web: "Current or externally verifiable facts need web research.",
          web_images: "A profile or visual answer needs images as well as web sources.",
        },
      },
      images: {
        type: "choice",
        instructions:
          "Would one clear photo of the subject make the answer materially better? Choose yes for a specific person, place, landmark, product or object the user could recognise. Choose no for concepts, advice, opinions, code or anything abstract.",
        criteria: {
          yes: "One good image of the subject helps the answer.",
          no: "An image would not improve the answer.",
        },
      },
      useful: {
        type: "noul",
        instructions: [
          "Is this message a clear, useful request the assistant can act on and answer substantively?",
          input.history.length === 0
            ? "This is the first message in a new chat, so be strict: bare greetings, random input, tests and content-free single words are not useful. A single topic word that names something to explain, such as 'midterms' or 'inflation', can be useful."
            : "This is a follow-up in an existing conversation, so short clarifications, follow-ups, thanks and conversational replies can be useful.",
        ].join(" "),
        criteria: {
          true: "A clear question, task or useful follow-up that can produce a substantive answer.",
          false: "Noise, a test, random input, a bare greeting or a message with no actionable content.",
        },
      },
    },
    signal: input.ctx.signal,
    timeoutMs: v75PlanTimeoutMs(),
  });

  if (result) {
    input.ctx.metrics.decisionCalls += 1;
    addUsage(input.ctx, result.usage);
  }

  const skillRaw = readChoice(result?.answers.skill, [
    "answer",
    "research",
    "fact-file",
    "compare",
    "plan",
    "write",
    "code",
    "transform",
  ]);
  const skillId = (skillRaw as V75SkillId | null) ?? shortlistSkill({ message: input.message, signals });
  const chosenSkill = getSkill(skillId) ?? getSkill("answer")!;
  const allowedShapes = new Set(chosenSkill.manifest.shapes.map((shape) => shape.id));
  const shapeRaw = readChoice(result?.answers.shape, allShapeIds());
  const fallbackShape =
    skillId === "answer" && signals.explainRequest
      ? "explain"
      : skillId === "write" && signals.messageRequest
        ? /e-?mail/i.test(input.message)
          ? "email"
          : "message"
        : skillId === "plan" && signals.planningRequest
          ? "plan-timeline"
          : skillId === "research" && /^(?:is it true|is it|can you verify|did|does)\b/i.test(input.message)
            ? "fact-check"
            : defaultShapeFor(skillId);
  let shapeId =
    shapeRaw && allowedShapes.has(shapeRaw)
      ? shapeRaw
      : fallbackShape;
  if (
    skillId === "compare" &&
    shapeId === "weighted" &&
    !/\b(?:weight|weighted|prioriti[sz]e|score|scoring|most important|rank)\b/i.test(
      input.message,
    )
  ) {
    shapeId = "table";
  }
  const evidenceRaw =
    readChoice(result?.answers.evidence) ??
    readChoice(result?.answers.evidence_need) ??
    null;
  const evidence: V75EvidenceNeed = normalizeEvidenceNeed(chosenSkill, evidenceRaw);
  const imagesRaw = readChoice(result?.answers.images, ["yes", "no"]);
  const wantsImages =
    imagesRaw === "yes" ||
    (imagesRaw === null &&
      signals.entitySubject &&
      chosenSkill.manifest.id !== "code");
  const usefulRaw = readNoul(result?.answers.useful);
  const usefulFloor = input.history.length === 0 ? 0.55 : 0.35;
  const lowValue = usefulRaw !== null && usefulRaw < usefulFloor;
  const confidence = Math.max(
    0.5,
    Math.min(
      0.98,
      readConfidence(result?.answers.skill) ??
        readConfidence(result?.answers.shape) ??
        0.8,
    ),
  );
  const usedDecision = Boolean(result && (skillRaw || shapeRaw));
  return build({
    skillId,
    shapeId,
    evidence,
    wantsImages,
    lowValue,
    source: usedDecision ? "d1" : "fallback",
    confidence: usedDecision ? confidence : 0.62,
  });
}
