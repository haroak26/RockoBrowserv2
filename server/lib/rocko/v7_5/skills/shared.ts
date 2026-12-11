import type {
  PrepareInput,
  V75Check,
  V75Workspace,
} from "../types";
import { wordCount } from "../text";
import { lengthBudgetForShape } from "../config";

export function createWorkspace(input: PrepareInput, playbook = ""): V75Workspace {
  return {
    plan: input.plan,
    evidence: input.evidence,
    attachments: input.attachments,
    points: [],
    verdict: null,
    facts: [],
    entity: entityFromMessage(input.message),
    heroImage: input.evidence.images[0]?.imageUrl ?? null,
    supportingImages: input.evidence.images
      .slice(1, 3)
      .map((source) => source.imageUrl)
      .filter((url): url is string => Boolean(url)),
    constraints: input.constraints,
    playbook,
    notes: [],
  };
}

export function entityFromMessage(message: string): string {
  const clean = message.replace(/\s+/g, " ").trim();
  const explicit =
    /\b(?:about|profile of|overview of|history of|who is|who was|what is|what are|what's|facts about|tell me about)\s+([^?.,\n]{2,80})/i.exec(
      clean,
    );
  if (explicit?.[1]) {
    return explicit[1]
      .replace(/^(?:the|a|an)\s+/i, "")
      .replace(/\s+(?:and|but|please|now)\b.*$/i, "")
      .trim()
      .slice(0, 80);
  }
  return clean.slice(0, 80);
}

export function evidencePoints(input: PrepareInput, limit = 4): string[] {
  const values: string[] = [];
  for (const source of input.evidence.sources) {
    const excerpt = source.excerpt.replace(/\s+/g, " ").trim();
    if (!excerpt) continue;
    const first = excerpt.split(/(?<=[.!?])\s+/)[0] ?? excerpt;
    if (first.length >= 30) values.push(first.slice(0, 220));
    if (values.length >= limit) break;
  }
  if (values.length === 0) {
    for (const page of input.evidence.pages) {
      const first = page.text.split(/(?<=[.!?])\s+/)[0] ?? page.text;
      if (first.length >= 30) values.push(first.slice(0, 220));
      if (values.length >= limit) break;
    }
  }
  return values;
}

export function tokenSupported(value: string, evidence: string): boolean {
  const numbers = [
    ...value.matchAll(/\b\d[\d,.]*(?:\s?(?:%|percent|million|billion|trillion))?\b/gi),
  ].map((match) => match[0].toLowerCase());
  if (numbers.length === 0) return true;
  const haystack = evidence.toLowerCase();
  return numbers.some((token) => haystack.includes(token.slice(0, 40)));
}

export function factLines(workspace: V75Workspace): string {
  if (workspace.facts.length === 0) return "";
  return workspace.facts
    .map((fact) => `${fact.label}: ${fact.value}`)
    .join("\n");
}

export function pointLines(workspace: V75Workspace): string {
  return workspace.points.map((point, index) => `${index + 1}. ${point}`).join("\n");
}

export function constraintsBlock(workspace: V75Workspace): string {
  const values = [
    workspace.constraints.budget ? `budget: ${workspace.constraints.budget}` : "",
    workspace.constraints.deadline ? `deadline: ${workspace.constraints.deadline}` : "",
    workspace.constraints.recipient ? `recipient: ${workspace.constraints.recipient}` : "",
    workspace.constraints.length ? `length: ${workspace.constraints.length}` : "",
  ].filter(Boolean);
  return values.length > 0 ? `Constraints: ${values.join("; ")}.` : "";
}

export function lengthRule(shapeId: string): string {
  return `Length: ${lengthBudgetForShape(shapeId)}.`;
}

export function commonChecks(
  draft: string,
  options: {
    minWords?: number;
    maxWords?: number;
    requireNoHeadings?: boolean;
  } = {},
): V75Check[] {
  const words = wordCount(draft);
  const checks: V75Check[] = [];
  const min = options.minWords ?? 0;
  const max = options.maxWords ?? 0;
  if (min > 0) {
    checks.push({
      id: "length_min",
      label: "Useful length",
      status: words >= min ? "pass" : "warn",
      detail: `${words} words; expected at least ${min}.`,
    });
  }
  if (max > 0) {
    checks.push({
      id: "length_max",
      label: "Length limit",
      status: words <= max ? "pass" : "warn",
      detail: `${words} words; expected at most ${max}.`,
    });
  }
  if (options.requireNoHeadings) {
    checks.push({
      id: "no_headings",
      label: "No headings",
      status: /^\s*#{1,6}\s+\S/m.test(draft) ? "warn" : "pass",
      detail: /^\s*#{1,6}\s+\S/m.test(draft)
        ? "Short answers should not use section headings."
        : undefined,
    });
  }
  return checks;
}

export function titleFromDraft(draft: string): string {
  const heading = /^\s*#\s+(.+)$/m.exec(draft);
  if (heading) return heading[1].replace(/\s+/g, " ").trim();
  const first = draft.split("\n").find((line) => line.trim());
  return first ? first.replace(/^[#*_`-]+/, "").replace(/\*+$/, "").trim().slice(0, 80) : "";
}
