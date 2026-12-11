import type { AgentDeliverable } from "@shared/rocko";
import type { OutputFormat } from "../../shared/events";
import type { InteractionMode } from "../../shared/intent";

export type SkillKind = "deliverable" | "playbook" | "topic";
export type SkillToolPolicy = "none" | "web" | "fetch" | "actions";

export interface SkillCard {
  id: string;
  kind: SkillKind;
  label: string;
  description: string;
  triggers: RegExp[];
  aliases: string[];
  deliverable: AgentDeliverable;
  format: OutputFormat;
  mode?: InteractionMode;
  prompt: string;
  checklist: string[];
  maxTokens: number;
  tools: SkillToolPolicy;
  thinking?: boolean;
  terminology?: string[];
}

export interface SkillSelection {
  primary: SkillCard;
  supporting: SkillCard[];
  format: OutputFormat;
  score: number;
  confidence: number;
  corrections: { from: string; to: string }[];
}

export interface SkillSearchResult {
  card: SkillCard;
  score: number;
}
