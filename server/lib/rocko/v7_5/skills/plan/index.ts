import type { RockoSkill, V75Check, V75Workspace } from "../../types";
import { commonChecks, constraintsBlock, createWorkspace, lengthRule } from "../shared";

export const planSkill: RockoSkill = {
  manifest: {
    id: "plan",
    label: "Plan",
    description: "Turn a goal into concrete steps, a checklist or a practical timeline.",
    when: [
      "The user asks for a plan, roadmap, schedule, itinerary, checklist or agenda.",
      "The answer is a sequence of actions the user can follow.",
    ],
    evidence: "none",
    defaultEvidence: "none",
    defaultShape: "steps",
    shapes: [
      {
        id: "steps",
        label: "Steps",
        when: "A practical sequence of actions.",
        renderer: "guide",
        deliverable: "plan",
        length: [200, 500],
      },
      {
        id: "plan-timeline",
        label: "Timeline",
        when: "Dates, phases or an itinerary matter.",
        renderer: "guide",
        deliverable: "plan",
        length: [450, 800],
      },
    ],
  },

  async prepare(input) {
    return createWorkspace(input);
  },

  brief(workspace: V75Workspace) {
    const timeline = workspace.plan.shape.id === "plan-timeline";
    return [
      timeline
        ? "Write a practical day-by-day plan. Format: one-line overview, day blocks, a cost and transport note, then one backup option."
        : "Write numbered steps in the order the user should do them. Format: one-line goal, numbered steps, then the first action.",
      timeline
        ? "Open with the trip length, then label ranges as Days 1-5, not Day 1, Day 5. Cover every day in the requested window and finish the last day."
        : "",
      "Every step must be concrete, testable and finish with a clear outcome.",
      "Include timing, dependencies and the first action.",
      "Do not use vague advice such as do more research.",
      "Do not invent specific calendar dates unless the user supplied them. Use Day 1, Day 2 or relative timing instead.",
      workspace.plan.shape.id === "plan-timeline"
        ? "Include a rough cost range, one transport note and one backup or rain option before the final day."
        : "",
      lengthRule(workspace.plan.shape.id),
      constraintsBlock(workspace),
    ]
      .filter(Boolean)
      .join("\n");
  },

  finalize(draft) {
    return draft
      .replace(/\bDay\s*(\d+)\s*,\s*Day\s*(\d+)\b/gi, "Days $1-$2")
      .replace(/\bDays?\s*(\d+)\s*,\s*(\d+)\b/gi, "Days $1-$2")
      .replace(/[ \t]+$/gm, "");
  },

  checks(draft, workspace) {
    const checks: V75Check[] = commonChecks(draft, {
      minWords: 60,
      maxWords: workspace.plan.shape.length[1] + 140,
    });
    const numbered = (draft.match(/^\s*\d+[.)]\s+\S/gm) ?? []).length;
    const days = (
      draft.match(/^\s*(?:[-*]\s+\*{0,2}Day\b|#{1,6}\s+(?:Day|Phase)\b)/gim) ?? []
    ).length;
    checks.push({
      id: "steps",
      label: "Actionable steps",
      status: numbered + days >= 3 ? "pass" : hasBullets(draft) ? "warn" : "fail",
      detail: `${numbered} numbered steps, ${days} day steps.`,
    });
    if (workspace.plan.shape.id === "plan-timeline") {
      checks.push({
        id: "dates",
        label: "Dates",
        status: /\b(?:day|week|month|q[1-4]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{4})\b/i.test(
          draft,
        )
          ? "pass"
          : "warn",
        detail: "Add dates or phases to the timeline.",
      });
    }
    return checks;
  },
};

function hasBullets(value: string): boolean {
  return /^\s*[-*]\s+\S/gm.test(value);
}
