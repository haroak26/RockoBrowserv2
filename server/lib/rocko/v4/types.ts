import type { AgentDeliverable } from "@shared/rocko";
import type { OutputFormat } from "../shared/events";
import type { V4Skill } from "./skills";

export type V4Lane = "direct" | "research" | "images" | "action";

export type V4Complexity = "low" | "medium" | "high";

export interface V4Plan {
  lane: V4Lane;
  format: OutputFormat;
  deliverable: AgentDeliverable;
  skill: V4Skill;
  needsSearch: boolean;
  queries: string[];
  explicitUrl: string | null;
  complexity: V4Complexity;
  thinking: boolean;
  ambiguous: boolean;
  source: "d1" | "heuristic";
  confidence: number;
}

export interface V4ArbiterResult {
  needsSearch: boolean;
  needsTools: boolean;
  deliverable: AgentDeliverable | null;
  complexity: V4Complexity | null;
  usage: unknown;
}

export interface V4FetchedPage {
  url: string;
  title: string;
  text: string;
}

export interface V4Evidence {
  sources: import("@shared/search").WebSearchSource[];
  pages: V4FetchedPage[];
  notes: string;
  queries: string[];
  attempted: boolean;
  sufficient: boolean;
  usedImages: boolean;
}
