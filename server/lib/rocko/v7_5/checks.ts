import { looksLikeReasoning } from "@shared/reasoning";
import { checkSkill, getSkill } from "./skills";
import {
  citationNumbers,
  hasRawUrl,
  hasSourceHeading,
  hasTable,
  PLACEHOLDER_TOKEN,
  wordCount,
} from "./text";
import type { V75Check, V75Plan, V75Workspace } from "./types";

function numberTokens(text: string): string[] {
  return [...text.matchAll(/\b\d[\d,.]*(?:\s?(?:%|percent|million|billion|trillion))?\b/gi)]
    .map((match) => match[0].replace(/\s+/g, " ").toLowerCase())
    .filter((token) => token.replace(/\D/g, "").length > 1);
}

function globalChecks(
  draft: string,
  plan: V75Plan,
  workspace: V75Workspace,
): V75Check[] {
  const checks: V75Check[] = [];
  if (plan.skillId !== "code") {
    checks.push({
      id: "no_source_section",
      label: "No source list",
      status: hasSourceHeading(draft) ? "fail" : "pass",
      detail: hasSourceHeading(draft)
        ? "Remove the Sources/References section; sources belong in the trace."
        : undefined,
    });
    checks.push({
      id: "no_raw_urls",
      label: "No raw URLs",
      status: hasRawUrl(draft) ? "warn" : "pass",
      detail: hasRawUrl(draft) ? "Move raw URLs to the source list." : undefined,
    });
  }
  const sourceListBlock =
    /(?:^|\n)\s*\[\d+\]\s+\S[\s\S]*?(?:\n\s*\[\d+\]\s+\S)|(?:^|\n)\s*\[\d+\]\s+\S(?:[\s\S]*\n)(?:published:|\*)/;
  if (plan.skillId !== "code") {
    checks.push({
      id: "no_source_list",
      label: "No source list",
      status: sourceListBlock.test(draft) ? "fail" : "pass",
      detail: sourceListBlock.test(draft)
        ? "Remove the numbered source list; sources belong in the trace."
        : undefined,
    });
  }
  const placeholderResidual = draft
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\d{1,2}\]/g, "")
    .replace(new RegExp(PLACEHOLDER_TOKEN.source, "g"), "");
  checks.push({
    id: "placeholders",
    label: "No placeholders",
    status: /\[[^\]]{2,60}\]|\{\{[^}]+\}\}/.test(placeholderResidual)
      ? "warn"
      : "pass",
    detail: "Replace bracketed placeholders with real content.",
  });
  const citations = citationNumbers(draft);
  if (citations.length > 0) {
    const sourceCount = workspace.evidence.sources.length;
    const invalid = citations.filter((value) => value < 1 || value > sourceCount);
    checks.push({
      id: "citation_range",
      label: "Citation numbers match sources",
      status: invalid.length > 0 ? "fail" : "pass",
      detail:
        invalid.length > 0
          ? `Citations point to sources not in the trace: ${[...new Set(invalid)].join(", ")}.`
          : undefined,
    });
  }
  const evidenceText = [
    workspace.evidence.notes,
    ...workspace.evidence.sources.map((source) => `${source.title} ${source.excerpt}`),
  ].join(" ");
  if (evidenceText.trim() && plan.evidenceNeed !== "none") {
    const unsupported = numberTokens(draft).filter(
      (token) => !evidenceText.toLowerCase().includes(token),
    );
    checks.push({
      id: "numbers_supported",
      label: "Numbers supported",
      status: unsupported.length > 2 ? "warn" : "pass",
      detail:
        unsupported.length > 2
          ? `Check these numbers: ${unsupported.slice(0, 4).join(", ")}.`
          : undefined,
    });
  }
  const [min, max] = plan.shape.length;
  const words = wordCount(draft);
  checks.push({
    id: "length",
    label: "Useful length",
    status: words >= Math.round(min * 0.5) && words <= max + 180 ? "pass" : "warn",
    detail: `${words} words; target ${min}-${max}.`,
  });
  const reasoning = looksLikeReasoning(draft, {
    task: plan.skillId,
    layout: plan.shape.id,
  });
  checks.push({
    id: "no_reasoning",
    label: "No visible reasoning",
    status:
      reasoning.detected && reasoning.confidence >= 0.85 ? "fail" : "pass",
    detail:
      reasoning.detected && reasoning.confidence >= 0.85
        ? "The answer exposes analysis or planning. Return only the finished answer."
        : undefined,
  });
  if (
    (plan.skillId === "compare") &&
    !hasTable(draft)
  ) {
    checks.push({
      id: "table_shape",
      label: "Table",
      status: "fail",
      detail: "The comparison needs a table.",
    });
  }
  return checks;
}

export function runChecks(
  draft: string,
  plan: V75Plan,
  workspace: V75Workspace,
): V75Check[] {
  const checks = globalChecks(draft, plan, workspace);
  const skill = getSkill(plan.skillId);
  if (skill) checks.push(...checkSkill(skill, draft, workspace));
  return checks;
}

export function checkStatus(checks: V75Check[]): "verified" | "partial" | "failed" {
  if (checks.some((check) => check.status === "fail")) return "failed";
  if (checks.some((check) => check.status === "warn")) return "partial";
  return "verified";
}
