import type { RockoSkill, V75Workspace } from "../../types";
import { createWorkspace, commonChecks, constraintsBlock, lengthRule } from "../shared";

export const answerSkill: RockoSkill = {
  manifest: {
    id: "answer",
    label: "Answer",
    description: "A direct answer or explanation that does not need a specialist method.",
    when: [
      "General questions, explanations, advice, definitions, follow-ups and short conversation.",
      "The request does not need research, an artifact, code, a comparison or a formal document.",
    ],
    evidence: "none",
    defaultEvidence: "none",
    defaultShape: "direct",
    shapes: [
      {
        id: "direct",
        label: "Direct",
        when: "A short answer, recommendation or explanation.",
        renderer: "markdown",
        deliverable: "answer",
        length: [130, 240],
      },
      {
        id: "explain",
        label: "Explain",
        when: "Teach a concept, compare ideas or give a worked example.",
        renderer: "markdown",
        deliverable: "answer",
        length: [200, 380],
      },
    ],
  },

  async prepare(input) {
    return createWorkspace(input);
  },

  brief(workspace: V75Workspace) {
    const shape = workspace.plan.shape.id;
    if (shape === "explain") {
      return [
        "Write a plain-language explanation.",
        "Format: one-sentence answer, how it works, one concrete example, one caveat. Never use an H1.",
        "Start with a one-sentence answer, then explain how it works.",
        "Include one concrete example and one common mistake.",
        "Use a short bullet list for the key steps or benefits when it makes the answer easier to scan.",
        "Use headings only if the answer is longer than 250 words.",
        "Aim for 200-360 words and make the explanation genuinely complete.",
        lengthRule(shape),
        constraintsBlock(workspace),
      ]
        .filter(Boolean)
        .join(" ");
    }
    return [
      "Answer directly. Lead with a one-sentence definition or answer.",
      "Format: one-sentence answer, then one short paragraph or 2-4 bullets, then a one-line takeaway. Never use a table or an H1.",
      "Then add 2-4 short bullet points covering how it works, one concrete example and one common mistake or caveat.",
      "Use one opening paragraph, a compact list when it helps, and a one-line takeaway.",
      "Include the practical detail a reader needs, not just a general description.",
      "Do not use headings. Do not restate the question.",
      "Aim for 130-220 words.",
      lengthRule(shape),
      constraintsBlock(workspace),
    ]
      .filter(Boolean)
      .join(" ");
  },

  finalize(draft) {
    return draft;
  },

  checks(draft, workspace) {
    return commonChecks(draft, {
      minWords: 30,
      maxWords: workspace.plan.shape.length[1] + 80,
      requireNoHeadings:
        workspace.plan.shape.id === "direct" &&
        draft.trim().split(/\s+/).length < 220,
    });
  },
};
