import type { RockoSkill, V75Check, V75Workspace } from "../../types";
import { commonChecks, constraintsBlock, createWorkspace, lengthRule } from "../shared";

export const transformSkill: RockoSkill = {
  manifest: {
    id: "transform",
    label: "Transform",
    description: "Summarise, rewrite, extract or translate existing text without adding new facts.",
    when: [
      "The user supplies text and asks to summarise, shorten, rewrite, proofread, extract or translate it.",
      "The user asks to convert a document into a different shape.",
    ],
    evidence: "none",
    defaultEvidence: "none",
    defaultShape: "rewrite",
    shapes: [
      {
        id: "summarize",
        label: "Summarise",
        when: "Condense text to its key points.",
        renderer: "markdown",
        deliverable: "document",
        length: [60, 250],
      },
      {
        id: "rewrite",
        label: "Rewrite",
        when: "Rewrite text in a different tone or structure.",
        renderer: "markdown",
        deliverable: "document",
        length: [60, 400],
      },
      {
        id: "extract",
        label: "Extract",
        when: "Pull structured facts, names or data out of text.",
        renderer: "markdown",
        deliverable: "document",
        length: [40, 250],
      },
    ],
  },

  async prepare(input) {
    return createWorkspace(input);
  },

  brief(workspace: V75Workspace) {
    const shape = workspace.plan.shape.id;
    return [
      "Format: lead with the main point, then a short list or two short paragraphs. Use a table only for structured extraction.",
      shape === "summarize"
        ? "Summarise the supplied text. Lead with the main point, then the essential supporting points."
        : shape === "extract"
          ? "Extract only the requested information. Use a compact list or table."
          : "Rewrite the supplied text in the requested tone and structure.",
      "Preserve meaning. Do not add facts, names or numbers that are not in the source.",
      lengthRule(shape),
      constraintsBlock(workspace),
    ]
      .filter(Boolean)
      .join("\n");
  },

  finalize(draft) {
    return draft;
  },

  checks(draft, workspace) {
    const checks: V75Check[] = commonChecks(draft, {
      minWords: 20,
      maxWords: workspace.plan.shape.length[1] + 100,
    });
    return checks;
  },
};
