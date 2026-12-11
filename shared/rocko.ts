export const AGENT_DELIVERABLES = [
  "answer",
  "slides",
  "document",
  "spreadsheet",
  "code",
  "message",
  "visual",
  "plan",
] as const;

export type AgentDeliverable = (typeof AGENT_DELIVERABLES)[number];

export function isAgentDeliverable(value: unknown): value is AgentDeliverable {
  return (
    typeof value === "string" &&
    (AGENT_DELIVERABLES as readonly string[]).includes(value)
  );
}

export const DELIVERABLE_LABELS: Record<AgentDeliverable, string> = {
  answer: "Direct answer",
  slides: "Slide deck",
  document: "Document",
  spreadsheet: "Spreadsheet",
  code: "Code",
  message: "Message",
  visual: "Visual layout",
  plan: "Plan",
};
