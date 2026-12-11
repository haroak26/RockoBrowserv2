import type { RockoSkill, V75Check, V75Workspace } from "../../types";
import { commonChecks, constraintsBlock, createWorkspace, lengthRule } from "../shared";

const PLAYBOOKS: Record<string, string> = {
  email: "Write a finished email with a subject line, greeting, short body, one clear ask and a sign-off.",
  message: "Write the finished short message in the user's voice with one clear ask or next step.",
  document: "Write the finished document with a clear title and short sections.",
};

function subjectFrom(message: string, workspace: V75Workspace): string {
  const explicit = /\bsubject\s*:\s*(.+)$/im.exec(message);
  if (explicit?.[1]) return explicit[1].trim().slice(0, 90);
  if (workspace.constraints.recipient) {
    return `Follow-up${workspace.constraints.deadline ? ` by ${workspace.constraints.deadline}` : ""} for ${workspace.constraints.recipient}`.slice(0, 90);
  }
  return workspace.constraints.deadline
    ? `Follow-up by ${workspace.constraints.deadline}`.slice(0, 90)
    : "Follow-up";
}

export const writeSkill: RockoSkill = {
  manifest: {
    id: "write",
    label: "Write",
    description: "Draft an email, message, post or short document ready to send.",
    when: [
      "The user asks to write, draft, reply to or rewrite an email, message, post or document.",
      "The deliverable is a finished piece of communication.",
    ],
    evidence: "none",
    defaultEvidence: "none",
    defaultShape: "document",
    shapes: [
      {
        id: "email",
        label: "Email",
        when: "A finished email with subject and sign-off.",
        renderer: "writing",
        deliverable: "message",
        length: [60, 220],
      },
      {
        id: "message",
        label: "Message",
        when: "A short chat, SMS or direct message.",
        renderer: "writing",
        deliverable: "message",
        length: [20, 140],
      },
      {
        id: "document",
        label: "Document",
        when: "A short post, note or document.",
        renderer: "writing",
        deliverable: "document",
        length: [250, 600],
      },
    ],
  },

  async prepare(input) {
    const shape = input.plan.shape.id;
    return createWorkspace(input, PLAYBOOKS[shape] ?? PLAYBOOKS.document);
  },

  brief(workspace: V75Workspace) {
    const shape = workspace.plan.shape.id;
    const lines = [
      workspace.playbook,
      "Return only the finished piece. Do not explain it or add a preamble.",
      "Use the user's details and constraints exactly.",
      "Never invent a name, place, date or detail the request did not give. When one is missing, use a clean bracketed placeholder such as [Name], [Location], [Date] or [Company].",
      lengthRule(shape),
      constraintsBlock(workspace),
    ];
    if (shape === "email") {
      lines.push("Format: Subject line, greeting, two or three short paragraphs, one clear ask, sign-off.");
      lines.push("Include a Subject: line, greeting, short body, clear ask and sign-off.");
      lines.push("The subject must name the action and include the deadline when the user gives one.");
    }
    if (shape === "message") {
      lines.push("Format: one short message with the ask or next step in the first or last sentence.");
    }
    if (shape === "document") {
      lines.push("Format: short title, then two or three short sections with H2 headings. Never use a table.");
    }
    return lines.filter(Boolean).join("\n");
  },

  finalize(draft, workspace) {
    if (workspace.plan.shape.id !== "email") return draft;
    if (/^\s*subject\s*:/im.test(draft)) return draft;
    return `Subject: ${subjectFrom(workspace.plan.message, workspace)}\n\n${draft}`;
  },

  checks(draft, workspace) {
    const checks: V75Check[] = commonChecks(draft, {
      minWords: workspace.plan.shape.id === "message" ? 10 : 30,
      maxWords: workspace.plan.shape.length[1] + 80,
    });
    if (workspace.plan.shape.id === "email") {
      checks.push({
        id: "email_subject",
        label: "Subject line",
        status: /^\s*subject\s*:/im.test(draft) ? "pass" : "fail",
        detail: /^\s*subject\s*:/im.test(draft) ? undefined : "Add a Subject: line.",
      });
      checks.push({
        id: "email_signoff",
        label: "Sign-off",
        status: /\b(?:best|regards|thanks|sincerely|cheers)\b[,\s]*$/im.test(draft)
          ? "pass"
          : "warn",
        detail: "Add a short sign-off.",
      });
    }
    return checks;
  },
};
