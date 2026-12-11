import { extractBriefJson } from "../../brief-model";
import type { RockoSkill, V75Workspace } from "../../types";
import { wordCount } from "../../text";
import {
  commonChecks,
  constraintsBlock,
  createWorkspace,
  evidencePoints,
  lengthRule,
  pointLines,
  tokenSupported,
} from "../shared";
import { citationNumbers, hasSourceHeading, headingCount } from "../../text";

const PLAYBOOKS: Record<string, string> = {
  brief:
    "Lead with the answer. Then explain what happened or what is true, why it matters, and what is uncertain. Use one short table only when numbers decide the point.",
  "fact-check":
    "Start with a clear verdict: true, false, mixed or unverified. Then give the strongest evidence for and against it, in plain language, and say what is still unknown.",
};

export const researchSkill: RockoSkill = {
  manifest: {
    id: "research",
    label: "Research",
    description:
      "A source-backed answer for current events, factual questions or claim checks.",
    when: [
      "The answer depends on current, recent or externally verifiable facts.",
      "The user asks for news, sources, a lookup, a fact check or market context.",
    ],
    evidence: "web",
    defaultEvidence: "web",
    defaultShape: "brief",
    shapes: [
      {
        id: "brief",
        label: "Brief",
        when: "Summarise what is known and why it matters.",
        renderer: "markdown",
        deliverable: "answer",
        length: [250, 450],
      },
      {
        id: "fact-check",
        label: "Fact check",
        when: "Verify a claim or premise and give a verdict.",
        renderer: "markdown",
        deliverable: "answer",
        length: [200, 350],
      },
    ],
  },

  async prepare(input) {
    const workspace = createWorkspace(input, PLAYBOOKS[input.plan.shape.id] ?? "");
    const evidenceText = [
      ...input.evidence.sources.map((source) => `${source.title} ${source.excerpt}`),
      ...input.evidence.pages.map((page) => `${page.title} ${page.text}`),
    ].join("\n");

    if (evidenceText.trim()) {
      const payload = await extractBriefJson({
        system: [
          "You extract the answer brief from web evidence for a smaller writer.",
          "Return only JSON with a points array.",
          "Use 5 to 7 short factual points when the evidence supports them, each one sentence, each supported by the supplied evidence. Prefer the most recent named developments, rules, dates and figures.",
          "For a fact-check, include verdict: True, False, Mixed or Unverified. The verdict is about the user's exact claim.",
          "Do not invent facts, numbers, names or dates.",
          'Shape: {"verdict":"False","points":["...","..."]}',
        ].join(" "),
        user: [
          `User request: ${input.message.slice(0, 2_000)}`,
          `Shape: ${input.plan.shape.id}`,
          "Evidence:",
          input.evidence.notes.slice(0, 3_500),
        ].join("\n\n"),
        signal: input.signal,
        onUsage: input.onUsage,
        onModelCall: input.onModelCall,
        log: input.log,
      });
      const verdict =
        typeof payload?.verdict === "string" &&
        /^(?:true|false|mixed|unverified)$/i.test(payload.verdict.trim())
          ? payload.verdict.trim()
          : null;
      workspace.verdict = verdict;
      const rawPoints = Array.isArray(payload?.points) ? payload.points : [];
      const points = rawPoints
        .map((point) => {
          if (typeof point === "string") return point;
          if (point && typeof point === "object") {
            const record = point as Record<string, unknown>;
            const value = record.point ?? record.text ?? record.claim ?? record.value;
            return typeof value === "string" ? value : "";
          }
          return "";
        })
        .map((point) => point.replace(/^[-*\d.\s]+/, "").trim())
        .filter((point) => point.length >= 20)
        .filter((point) => tokenSupported(point, evidenceText))
        .slice(0, 7);
      workspace.points = points;
    }
    if (workspace.points.length === 0) {
      workspace.points = evidencePoints(input, 4);
    }
    return workspace;
  },

  brief(workspace: V75Workspace) {
    return [
      "Write a sourced brief in your own words.",
      workspace.plan.shape.id === "fact-check"
        ? "Format: verdict, 2-3 short evidence paragraphs, then what is still unknown only if the evidence is mixed. No table and no headings."
        : "Open with the answer itself in one or two sentences, then 3-5 bullets or a compact table of developments.",
      workspace.plan.shape.id === "fact-check"
        ? `Start with the verdict: ${workspace.verdict ?? "True, False, Mixed or Unverified"}. Then explain the evidence. The verdict must match the user's claim. Do not add a speculative exception, hedge or contradictory sentence after the verdict.`
        : "Start with the direct answer. Then explain what happened or what is true, why it matters and what is uncertain.",
      workspace.points.length > 0
        ? `Cover these points in order:\n${pointLines(workspace)}`
        : "",
      workspace.plan.shape.id === "fact-check"
        ? "After the verdict, give 2-3 short evidence paragraphs. Do not hedge or contradict the verdict."
        : "Write the opening as plain sentences that answer the question. Do not label it.",
      workspace.plan.shape.id === "fact-check"
        ? "State what is still genuinely unknown only when the evidence is mixed or incomplete."
        : "Then present the supporting developments with dates and named rules or decisions.",
      workspace.plan.shape.id === "fact-check"
        ? ""
        : "Close with the single most important caveat or open question, phrased as a normal sentence. Do not use a closing label.",
      workspace.plan.shape.id === "fact-check"
        ? "Do not use a table for a fact check."
        : "Use 3-5 bullets for developments. Use a compact Markdown table only when comparing 3+ items across 2+ criteria, and never as the whole answer.",
      "Cite externally verifiable claims with [n]. Do not add a Sources section.",
      "Never repeat an idea you already covered. Each bullet must add new information the previous lines do not have.",
      "Aim for 250-450 words. Cover every supplied point; do not stop at one paragraph.",
      lengthRule(workspace.plan.shape.id),
      constraintsBlock(workspace),
    ]
      .filter(Boolean)
      .join("\n");
  },

  finalize(draft, workspace) {
    if (
      workspace.plan.shape.id === "fact-check" &&
      wordCount(draft) < 60 &&
      workspace.points.length > 0
    ) {
      return [
        `**Verdict: ${workspace.verdict ?? "Unverified"}.**`,
        "",
        ...workspace.points.map((point) => `- ${point}`),
      ].join("\n");
    }
    return draft;
  },

  checks(draft, workspace) {
    const checks = commonChecks(draft, {
      minWords: workspace.plan.shape.id === "fact-check" ? 90 : 120,
      maxWords: workspace.plan.shape.length[1] + 120,
    });
    const sourceCount = workspace.evidence.sources.length;
    const citations = citationNumbers(draft);
    checks.push({
      id: "citations",
      label: "Citations match sources",
      status:
        sourceCount === 0
          ? "skip"
          : citations.every((value) => value >= 1 && value <= sourceCount)
            ? "pass"
            : "fail",
      detail:
        sourceCount === 0
          ? "No live sources were available."
          : citations.length === 0
            ? "The answer contains no numbered citations."
            : undefined,
    });
    if (workspace.plan.shape.id === "fact-check") {
      const opening = draft.slice(0, 320);
      const verdict = /\b(?:true|false|mixed|unverified|yes|no)\b/i.exec(opening);
      checks.push({
        id: "verdict",
        label: "Clear verdict",
        status: verdict ? "pass" : "fail",
        detail: verdict ? undefined : "Start with True, False, Mixed or Unverified.",
      });
    }
    checks.push({
      id: "no_extra_sources",
      label: "No source list",
      status:
        hasSourceHeading(draft) || headingCount(draft) > 4 ? "warn" : "pass",
      detail: hasSourceHeading(draft)
        ? "Remove the Sources section."
        : headingCount(draft) > 4
          ? "Too many headings for a brief."
          : undefined,
    });
    return checks;
  },
};
