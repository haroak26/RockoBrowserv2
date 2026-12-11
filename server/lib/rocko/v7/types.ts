import type { AgentDeliverable } from "@shared/rocko";
import type { OutputFormat } from "../shared/events";
import type { V4Skill } from "../v4/skills";
import type { V6Complexity, V6Evidence, V6Lane, V6Move } from "../v6/types";

export type V7TaskId =
  | "normal"
  | "explain"
  | "research"
  | "current_events"
  | "fact_check"
  | "fact_file"
  | "compare"
  | "analyze"
  | "recommend"
  | "plan"
  | "create"
  | "message"
  | "code"
  | "visual"
  | "action"
  | "transform"
  | "attachment_analysis";

export type V7Sensitivity =
  | "political"
  | "high_stakes"
  | "contested"
  | "breaking"
  | "personal_data"
  | "none";

export type V7Layout =
  | "prose"
  | "brief"
  | "fact_file"
  | "table"
  | "code"
  | "visual"
  | "message";

export type V7LayoutVariant = "snapshot" | "timeline" | "numbers" | "qa";

export type V7StreamPolicy = "optimistic" | "guarded";

export type V7EntityKind =
  | "person"
  | "place"
  | "organization"
  | "event"
  | "product"
  | "concept"
  | "other"
  | "none";

export type V7VerificationStatus =
  | "pending"
  | "verified"
  | "partial"
  | "unverified"
  | "failed";

export type V7CheckStatus = "pass" | "warn" | "fail" | "skip";

export interface V7EvidencePlan {
  actions: ("search" | "images" | "fetch")[];
  minSources: number;
  preferFresh: boolean;
  imageSearch: boolean;
}

export interface V7VerificationPlan {
  checks: string[];
  label: string;
  minConfidence: number;
  requiredSections: string[];
  political: boolean;
  highStakes: boolean;
  factFile: boolean;
  factCheck: boolean;
  code: boolean;
  visual: boolean;
}

export interface V7WriterBudget {
  maxTokens: number;
  temperature: number;
  thinking: boolean;
}

export interface V7ToolPolicy {
  mode: "none" | "research" | "action";
  allowlist: string[];
}

export interface V7Constraints {
  budget: string | null;
  deadline: string | null;
  recipient: string | null;
  length: string | null;
}

export interface V7TurnContract {
  task: V7TaskId;
  sensitivities: V7Sensitivity[];
  layout: V7Layout;
  layoutVariant?: V7LayoutVariant;
  deliverable: AgentDeliverable;
  format: OutputFormat;
  lane: V6Lane;
  move: V6Move;
  constraints: V7Constraints;
  evidence: V7EvidencePlan;
  toolPolicy: V7ToolPolicy;
  writer: V7WriterBudget;
  verification: V7VerificationPlan;
  streamPolicy: V7StreamPolicy;
  acceptanceChecks: string[];
  skillIds: string[];
  clarify: boolean;
  missingSlots: string[];
  entityKind: V7EntityKind;
  maxTurns: number;
}

export interface V7TaskProfile {
  id: V7TaskId;
  label: string;
  description: string;
  deliverable: AgentDeliverable;
  layout: V7Layout;
  evidence: V7EvidencePlan;
  preferredSkills: string[];
  toolMode: "none" | "research" | "action";
  streamPolicy: V7StreamPolicy;
  thinking: boolean;
  maxTokens: number;
  temperature: number;
  requiredSections: string[];
  acceptanceChecks: string[];
  verificationChecks: string[];
  verificationLabel: string;
}

export interface V7SensitivityProfile {
  id: V7Sensitivity;
  label: string;
  description: string;
  evidence?: Partial<V7EvidencePlan>;
  requiredSections: string[];
  acceptanceChecks: string[];
  verificationChecks: string[];
  verificationLabel?: string;
  streamPolicy?: V7StreamPolicy;
}

export interface V7Plan {
  message: string;
  task: V7TaskId;
  sensitivities: V7Sensitivity[];
  profile: V7TaskProfile;
  constraints: V7Constraints;
  skill: V4Skill;
  skills: V4Skill[];
  supportingSkills: V4Skill[];
  lane: V6Lane;
  move: V6Move;
  format: OutputFormat;
  deliverable: AgentDeliverable;
  layout: V7Layout;
  layoutVariant?: V7LayoutVariant;
  queries: string[];
  explicitUrl: string | null;
  complexity: V6Complexity;
  effort: number;
  thinking: boolean;
  needsClarification: boolean;
  missingSlots: string[];
  entityKind: V7EntityKind;
  source: "d1" | "fallback";
  confidence: number;
  candidates: V4Skill[];
  contract: V7TurnContract;
}

export interface V7PlanResult {
  plan: V7Plan;
  candidates: V4Skill[];
}

export type V7Evidence = V6Evidence;

export interface V7VerificationCheck {
  id: string;
  label: string;
  status: V7CheckStatus;
  detail?: string;
  confidence?: number;
}

export interface V7Verification {
  id: string;
  status: V7VerificationStatus;
  label: string;
  summary: string;
  checks: V7VerificationCheck[];
  latencyMs: number;
  policy: V7StreamPolicy;
  source: "deterministic" | "d1" | "mixed";
}

export interface V7TurnResult {
  index: number;
  move: V6Move;
  draft: string;
  toolUsed: boolean;
  finishReason: string | null;
  streamed: boolean;
  reasoningSuppressed?: boolean;
}

export const TASK_ALIASES: Record<string, V7TaskId> = {
  simple: "normal",
  quick: "normal",
  question: "normal",
  answer: "normal",
  direct: "normal",
  web_research: "research",
  webresearch: "research",
  web_search: "research",
  search: "research",
  news: "current_events",
  current_events: "current_events",
  factfile: "fact_file",
  fact_file: "fact_file",
  profile: "fact_file",
  factcheck: "fact_check",
  fact_check: "fact_check",
  verify: "fact_check",
  comparison: "compare",
  analysis: "analyze",
  decision: "recommend",
  recommendation: "recommend",
  political: "research",
  high_stakes: "normal",
  medical: "normal",
  legal: "normal",
  financial: "normal",
  programming: "code",
  coding: "code",
  debug: "code",
  email: "message",
  itinerary: "plan",
  roadmap: "plan",
  writing: "create",
  document: "create",
  chart: "visual",
  dashboard: "visual",
  connector: "action",
  tool: "action",
  summarise: "transform",
  summarize: "transform",
  extract: "transform",
  translate: "transform",
};

export const SENSITIVITY_ALIASES: Record<string, V7Sensitivity> = {
  political: "political",
  politics: "political",
  election: "political",
  high_stakes: "high_stakes",
  highstakes: "high_stakes",
  medical: "high_stakes",
  legal: "high_stakes",
  financial: "high_stakes",
  contested: "contested",
  disputed: "contested",
  breaking: "breaking",
  news: "breaking",
  personal_data: "personal_data",
  pii: "personal_data",
  privacy: "personal_data",
  none: "none",
};

export const TASK_LABELS: Record<V7TaskId, string> = {
  normal: "Normal",
  explain: "Explain",
  research: "Search",
  current_events: "Current events",
  fact_check: "Fact check",
  fact_file: "Fact file",
  compare: "Compare",
  analyze: "Analyze",
  recommend: "Recommend",
  plan: "Plan",
  create: "Create",
  message: "Message",
  code: "Code",
  visual: "Visual",
  action: "Action",
  transform: "Transform",
  attachment_analysis: "Attachment analysis",
};
