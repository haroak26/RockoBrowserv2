import type { SourceRef } from "../v11/engine/types";

export type TaskKind = "research" | "analysis" | "compare" | "draft" | "action" | "synthesize";
export type TaskStatus = "pending" | "running" | "done" | "error";
export type TaskToolPolicy = "none" | "search" | "compute" | "all";

export interface V12Task {
  id: string;
  kind: TaskKind;
  goal: string;
  dependsOn: string[];
  tools: TaskToolPolicy;
  final: boolean;
  status: TaskStatus;
}

export interface V12Plan {
  tasks: V12Task[];
  depth: "concise" | "thorough";
  source: "d1" | "fallback";
  multiStep: boolean;
}

export interface V12TaskResult {
  task: V12Task;
  text: string;
  sources: SourceRef[];
  complete: boolean;
  turns: number;
  toolCalls: number;
  modelCalls: number;
  decisionCalls: number;
}

export interface V12TurnRequest {
  latest: string;
  raw?: string;
  attachmentText?: string;
  attachmentParts?: unknown[];
  prior: { role: "user" | "assistant"; content: string }[];
  connectors?: string[];
  skills?: string[];
  researchMode?: boolean;
}
