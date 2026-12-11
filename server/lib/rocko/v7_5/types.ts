import type { WebSearchSource } from "@shared/search";
import type { AgentDeliverable } from "@shared/rocko";
import type {
  V75EvidenceNeed,
  V75Presentation,
  V75Renderer,
  V75SkillId,
} from "@shared/rocko-v75";
import type { ChatAttachment, ChatTurnMessage } from "../shared/types";

export type { V75EvidenceNeed, V75Presentation, V75Renderer, V75SkillId };

export type V75Source = "d1" | "fallback";

export interface V75Signals {
  explicitUrl: string | null;
  wordCount: number;
  timeSensitive: boolean;
  imageRequest: boolean;
  codeRequest: boolean;
  comparisonRequest: boolean;
  factFileRequest: boolean;
  planningRequest: boolean;
  messageRequest: boolean;
  transformRequest: boolean;
  researchRequest: boolean;
  explainRequest: boolean;
  entitySubject: boolean;
  politicalRequest: boolean;
  highStakesRequest: boolean;
  greeting: boolean;
  attachments: string[];
}

export interface V75Constraints {
  budget: string | null;
  deadline: string | null;
  recipient: string | null;
  length: string | null;
}

export interface V75Evidence {
  sources: WebSearchSource[];
  pages: { url: string; title: string; text: string }[];
  images: WebSearchSource[];
  notes: string;
  usedSearch: boolean;
  usedImages: boolean;
  query: string;
}

export interface V75Shape {
  id: string;
  label: string;
  when: string;
  renderer: V75Renderer;
  deliverable: AgentDeliverable;
  length: [number, number];
}

export interface V75SkillManifest {
  id: V75SkillId;
  label: string;
  description: string;
  when: string[];
  shapes: V75Shape[];
  evidence: V75EvidenceNeed;
  defaultShape: string;
  defaultEvidence: V75EvidenceNeed;
}

export interface V75Plan {
  message: string;
  skillId: V75SkillId;
  skill: V75SkillManifest;
  shape: V75Shape;
  evidenceNeed: V75EvidenceNeed;
  presentation: V75Presentation;
  constraints: V75Constraints;
  signals: V75Signals;
  source: V75Source;
  confidence: number;
  latencyMs: number;
  fastPath: boolean;
  lowValue: boolean;
}

export interface V75Workspace {
  plan: V75Plan;
  evidence: V75Evidence;
  attachments: ChatAttachment[];
  points: string[];
  verdict: string | null;
  facts: { label: string; value: string }[];
  entity: string;
  heroImage: string | null;
  supportingImages: string[];
  constraints: V75Constraints;
  playbook: string;
  notes: string[];
}

export interface V75Check {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail" | "skip";
  detail?: string;
}

export interface V75FinalizeResult {
  text: string;
  changed: boolean;
  fixes: string[];
  checks: V75Check[];
}

export interface V75WriterResult {
  text: string;
  finishReason: string | null;
  streamed: boolean;
  emitted: string | null;
}

export interface V75Context {
  message: string;
  history: ChatTurnMessage[];
  attachments: ChatAttachment[];
}

export interface PrepareInput {
  message: string;
  history: ChatTurnMessage[];
  attachments: ChatAttachment[];
  plan: V75Plan;
  evidence: V75Evidence;
  constraints: V75Constraints;
  signal: AbortSignal;
  log: (message: string) => void;
  onUsage?: (usage: unknown) => void;
  onDecision?: () => void;
  onModelCall?: () => void;
}

export interface SkillShape extends V75Shape {}

export interface RockoSkill {
  manifest: V75SkillManifest;
  prepare(input: PrepareInput): Promise<V75Workspace>;
  brief(workspace: V75Workspace): string;
  finalize(draft: string, workspace: V75Workspace): string;
  checks(draft: string, workspace: V75Workspace): V75Check[];
}

export type DecisionAnswerReader = (answer: unknown) => string | null;
