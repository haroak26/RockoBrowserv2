import type { RockoSkill, V75Check, V75Workspace } from "../../types";
import { commonChecks, constraintsBlock, createWorkspace, lengthRule } from "../shared";
import { hasTable } from "../../text";
import { compareOptions } from "../../options";

export const compareSkill: RockoSkill = {
  manifest: {
    id: "compare",
    label: "Compare",
    description: "Compare options on criteria that change the decision and recommend one.",
    when: [
      "The user asks to compare options, choose between them or weigh trade-offs.",
      "Pros and cons, side-by-side tables, or which-is-better requests.",
    ],
    evidence: "web",
    defaultEvidence: "web",
    defaultShape: "table",
    shapes: [
      {
        id: "table",
        label: "Table",
        when: "A straightforward side-by-side comparison.",
        renderer: "matrix",
        deliverable: "answer",
        length: [260, 450],
      },
      {
        id: "weighted",
        label: "Weighted",
        when: "The user has priorities, scores or a weighted decision.",
        renderer: "matrix",
        deliverable: "answer",
        length: [260, 450],
      },
    ],
  },

  async prepare(input) {
    const workspace = createWorkspace(input);
    workspace.points = compareOptions(input.message);
    return workspace;
  },

  brief(workspace: V75Workspace) {
    const weighted = workspace.plan.shape.id === "weighted";
    return [
      "Write a comparison that ends with a recommendation.",
      "Format: one-line verdict or main trade-off, then the table, then why it matters and one caveat.",
      workspace.points.length > 0
        ? `Options: ${workspace.points.join(" vs ")}.`
        : "Use 2-4 options from the request.",
      weighted
        ? "Use 3-5 weighted criteria, show scores and totals, then give one recommendation."
        : "Use a compact Markdown table with 3-5 criteria as rows and 2-4 options as columns. Never use an empty or placeholder-only column.",
      "Mark unknown values as unknown once. Do not invent them and do not fill a whole column with repeated Not specified notes.",
      "Drop any criterion that has no evidence for one of the options instead of keeping a lopsided row.",
      "Do not include a price row unless the user asked about price. Do not include a price or battery figure unless the evidence gives that exact figure for that exact option.",
      "Use only the products named by the user. Do not switch to a newer model they did not ask about.",
      "If the evidence covers one option much better than the other, say so in one sentence and do not declare a confident winner.",
      "Put the recommendation first or immediately after the table, with the main trade-off.",
      lengthRule(workspace.plan.shape.id),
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
      minWords: 60,
      maxWords: workspace.plan.shape.length[1] + 120,
    });
    checks.push({
      id: "table",
      label: "Comparison table",
      status: hasTable(draft) ? "pass" : "fail",
      detail: hasTable(draft) ? undefined : "The comparison has no table.",
    });
    checks.push({
      id: "recommendation",
      label: "Recommendation",
      status: /\b(?:recommend|best|choose|pick|winner|trade-?off)\b/i.test(draft)
        ? "pass"
        : "warn",
      detail: "Add a clear recommendation and the main trade-off.",
    });
    return checks;
  },
};
