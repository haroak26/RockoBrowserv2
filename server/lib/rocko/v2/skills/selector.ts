import { normalizeRequest } from "../normalize";
import { SKILLS } from "./cards";
import type { SkillCard, SkillSearchResult, SkillSelection } from "./types";

const DEFAULT_SKILL = SKILLS.find((skill) => skill.id === "answer")!;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(text: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (!clean) return false;
  if (clean.includes(" ")) return text.includes(clean);
  return new RegExp(`\\b${escapeRegex(clean)}\\b`, "i").test(text);
}

function keywordScore(text: string, card: SkillCard): number {
  let score = 0;
  for (const trigger of card.triggers) {
    if (trigger.test(text)) score += 6;
  }
  for (const alias of card.aliases) {
    if (containsTerm(text, alias)) score += alias.includes(" ") ? 4 : 2.5;
  }
  if (containsTerm(text, card.label)) score += 3;
  const words = card.description.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3);
  for (const word of words) {
    if (new RegExp(`\\b${escapeRegex(word)}\\b`, "i").test(text)) score += 0.25;
  }
  return score;
}

function supportingScore(text: string, card: SkillCard): number {
  if (card.kind !== "playbook" && card.kind !== "topic") return 0;
  return keywordScore(text, card);
}

export function selectSkills(message: string, history: string[] = []): SkillSelection {
  const normalized = normalizeRequest(message).text;
  const currentText = normalized.toLowerCase();
  const historyText = history.slice(-2).join(" ").toLowerCase();
  const score = (card: SkillCard) =>
    keywordScore(currentText, card) + keywordScore(historyText, card) * 0.35;

  const deliverableCards = SKILLS.filter(
    (skill) => skill.kind === "deliverable" && skill.id !== "answer",
  );
  const scored = deliverableCards
    .map((card) => ({ card, score: score(card) }))
    .sort((left, right) => right.score - left.score);
  const top = scored[0];
  const second = scored[1];
  const primary =
    top && top.score >= 2
      ? top.card
      : DEFAULT_SKILL;
  const primaryScore = top && top.score >= 2 ? top.score : 0;

  const playbooks = SKILLS.filter(
    (skill) => skill.kind === "playbook" || skill.kind === "topic",
  )
    .map((card) => ({
      card,
      score:
        supportingScore(currentText, card) +
        supportingScore(historyText, card) * 0.35,
    }))
    .filter((entry) => entry.score >= 2)
    .sort((left, right) => right.score - left.score)
    .slice(0, 2);

  if (primary.id === "answer" && playbooks.length > 0) {
    const playbook = playbooks[0].card;
    if (playbook.deliverable !== "answer") {
      const matching = SKILLS.find(
        (skill) => skill.kind === "deliverable" && skill.deliverable === playbook.deliverable && skill.format === playbook.format,
      );
      if (matching) {
        return {
          primary: matching,
          supporting: playbooks.map((entry) => entry.card).filter((card) => card.id !== matching.id),
          format: matching.format,
          score: playbooks[0].score,
          confidence: 0.5,
          corrections: normalizeRequest(message).corrections,
        };
      }
    }
  }

  const total = primaryScore + (second?.score ?? 0) + 3;
  return {
    primary,
    supporting: playbooks.map((entry) => entry.card),
    format: primary.format,
    score: primaryScore,
    confidence: primaryScore / total,
    corrections: normalizeRequest(message).corrections,
  };
}

export function searchSkills(query: string, limit = 3): SkillSearchResult[] {
  const normalized = normalizeRequest(query).text.toLowerCase();
  if (!normalized.trim()) return [];
  return SKILLS.map((card) => ({
    card,
    score: keywordScore(normalized, card),
  }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, 6)));
}

export function skillCardText(card: SkillCard): string {
  return [
    `${card.label}: ${card.description}`,
    card.prompt,
    card.checklist.length > 0 ? `Checklist: ${card.checklist.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function skillToolResult(query: string): string {
  const results = searchSkills(query, 3);
  if (results.length === 0) {
    return JSON.stringify({ query, skills: [] });
  }
  return JSON.stringify({
    query,
    skills: results.map(({ card }) => ({
      id: card.id,
      label: card.label,
      description: card.description,
      format: card.format,
      deliverable: card.deliverable,
      prompt: card.prompt,
      checklist: card.checklist,
    })),
  });
}
