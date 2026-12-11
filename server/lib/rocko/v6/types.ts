import type { AgentDeliverable } from "@shared/rocko";
import type { WebSearchSource } from "@shared/search";
import type { OutputFormat } from "../shared/events";
import type { V4Skill } from "../v4/skills";

export type V6TaskType =
  | "answer"
  | "research"
  | "create"
  | "code"
  | "plan"
  | "message"
  | "visual"
  | "action";

export type V6Move = "answer" | "search" | "fetch" | "images" | "tool";

export type V6Lane = "direct" | "research" | "images" | "action";

export type V6Complexity = "low" | "medium" | "high";

export interface V6Plan {
  task: V6TaskType;
  move: V6Move;
  lane: V6Lane;
  format: OutputFormat;
  deliverable: AgentDeliverable;
  skill: V4Skill;
  supportingSkills: V4Skill[];
  queries: string[];
  explicitUrl: string | null;
  complexity: V6Complexity;
  thinking: boolean;
  source: "d1" | "fallback";
  confidence: number;
}

export interface V6FetchedPage {
  url: string;
  title: string;
  text: string;
}

export interface V6Evidence {
  sources: WebSearchSource[];
  pages: V6FetchedPage[];
  notes: string;
  searches: string[];
  attempted: boolean;
  usedImages: boolean;
}

export type V6ReviewVerdict = "finish" | "revise" | "research" | "answer" | "clarify";

export type V6ReviewIssue =
  | "none"
  | "missing_detail"
  | "too_generic"
  | "unsupported"
  | "wrong_format"
  | "incomplete"
  | "off_topic";

export interface V6Review {
  verdict: V6ReviewVerdict;
  issue: V6ReviewIssue;
  reason: string;
  latencyMs: number;
  source: "d1" | "fallback" | "deterministic";
}

export interface V6TurnResult {
  index: number;
  move: V6Move;
  draft: string;
  toolUsed: boolean;
  finishReason: string | null;
  emptyReason?: string;
}

export const TASK_LABELS: Record<V6TaskType, string> = {
  answer: "Simple",
  research: "Research",
  create: "Create",
  code: "Code",
  plan: "Plan",
  message: "Message",
  visual: "Visual",
  action: "Action",
};

export const MOVE_LABELS: Record<V6Move, string> = {
  answer: "Answer directly",
  search: "Search the web",
  fetch: "Read the link",
  images: "Find images",
  tool: "Use a connected tool",
};

export const REVIEW_LABELS: Record<V6ReviewVerdict, string> = {
  finish: "Ready to present",
  revise: "One more pass",
  research: "Needs more evidence",
  answer: "Write the answer now",
  clarify: "Needs a clarification",
};
