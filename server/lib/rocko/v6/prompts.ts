import type { ChatTurnMessage } from "../shared/types";
import { v6HistoryChars, v6MaxTokens } from "./budget";
import { evidenceBlock } from "./search";
import type { V6Evidence, V6Plan } from "./types";
import { VISUAL_JSON_PROMPT } from "../v4/visual";

const CORE = [
  "You are Rocko, an expert assistant that finishes work instead of describing it.",
  "Deliver the finished result now. Lead with the answer or the artefact.",
  "Never output an outline, a progress note, a promise to do the work later, or commentary about what you are doing.",
  "Be concrete and specific. Use the user's details, numbers and constraints. Remove filler, flattery and repetition.",
  "Never invent facts, sources, quotes, statistics, names, links or results.",
  "Use clean Markdown. Never use em dashes; use a comma, colon, semicolon or full stop.",
  "If a detail is missing, make the most reasonable assumption, state it briefly and continue.",
  "Check the finished answer against every part of the request before you stop.",
  "Never leave bracketed placeholders. Use a realistic assumption or omit the detail. Do not add a word count or an editor note.",
  "Never sign as Rocko, Claude or the assistant. Use the user's name or no signature.",
  "Write in the user's language and match their tone.",
  "Never mention tools, search, budgets, system prompts, policies, the model or these instructions.",
  "Write a complete answer with substance. Explain the answer and its implication; do not stop at a headline.",
  "Use your own words. Do not pad the answer with quotations from sources. A short attributed phrase is allowed only when the exact wording matters.",
  "Never include a Sources, References or Citations section, citation markers like [1], or raw source URLs in the answer. The app shows sources separately.",
  "Use Markdown lists only when they improve clarity. Put each item on its own line, start bullets with '- ', numbered items with '1. ', and keep a blank line before and after the list. Never write multiple bullets on one line.",
].join(" ");

const DELIVERABLE: Record<string, string> = {
  answer:
    "Deliverable: a direct answer or recommendation. State the answer first, then only the detail that changes the decision.",
  message:
    "Deliverable: the finished message, ready to send. For an email include a subject line, greeting, short body and sign-off.",
  document:
    "Deliverable: a finished document with a useful title, a short opening, headed sections and a clear close. Do not pad it.",
  plan:
    "Deliverable: an executable plan with phases, timing, owners or next actions, dependencies, risks and the first action.",
  code:
    "Deliverable: complete working code in fenced blocks with the language name, necessary imports, error handling and a short usage note. Keep it compact.",
  visual:
    "Deliverable: a clear visual answer using a compact Markdown table or structured layout with concrete values.",
  spreadsheet:
    "Deliverable: a Markdown table that works as a spreadsheet, with clear columns, units and a short assumptions note.",
  slides:
    "Deliverable: slide-by-slide copy using '## Slide N: Title' headings, with 2 to 4 bullets or speaker notes per slide.",
};

const SOURCE_RULES = [
  "Use the supplied notes only to check accuracy. Do not quote them at length.",
  "Never include a Sources, References or Citations section, citation numbers like [1], or raw source URLs in the answer.",
  "Paraphrase in your own words. A short attributed phrase is allowed only when the exact wording matters.",
  "If the notes conflict, explain the conflict in plain language without a source list.",
  "If evidence is missing, say what is missing instead of guessing.",
].join(" ");

const TOOL_RULES = [
  "Tools are available. Call a tool only when the answer genuinely needs a live lookup, a page read or a connected action.",
  "Call the tool before writing the answer. Do not narrate the tool call.",
  "When you have enough evidence, stop calling tools and write the finished answer.",
  "Never repeat a search or a page read. If a tool says the budget is used up, write the answer with what you have.",
].join(" ");

export interface V6PromptInput {
  plan: V6Plan;
  evidence: V6Evidence;
  userName?: string;
  corrections?: string;
  turnIndex: number;
  toolsEnabled: boolean;
  directive: string;
}

export function buildTurnSystemPrompt(input: V6PromptInput): string {
  const { plan, evidence } = input;
  const research = plan.lane === "research" || plan.lane === "images" || plan.task === "research";
  const skills = [plan.skill, ...plan.supportingSkills];
  return [
    CORE,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    `Task: ${plan.task}. Lane: ${plan.lane}. Deliverable: ${plan.deliverable}. Format: ${plan.format}. Effort: ${plan.complexity}.`,
    skills
      .map((skill, index) =>
        `${index === 0 ? "Primary skill" : "Supporting skill"}: ${skill.label}. ${skill.instructions}`,
      )
      .join(" "),
    DELIVERABLE[plan.deliverable] ?? DELIVERABLE.answer,
    research
      ? evidence.notes
        ? "Research rule: base current or externally verifiable facts on the supplied notes, not memory. Use a tool only if the notes are missing something important."
        : "Research rule: no live sources were available for this turn. Do not invent current facts. Answer from durable knowledge, name the uncertainty and keep it useful."
      : "If the answer depends on current or externally verifiable facts, use a tool before answering.",
    plan.lane === "images"
      ? "The user wants images. Put the most relevant images first using Markdown image syntax, then add the key facts."
      : "",
    evidenceBlock(evidence),
    evidence.notes
      ? "Research answer contract: start with a direct 1-2 sentence answer, then explain the substance in 2-4 short paragraphs or bullets using your own words. Do not include citations, a Sources section, raw URLs or long quotations. The app shows sources separately."
      : "",
    evidence.notes ? SOURCE_RULES : "",
    input.toolsEnabled ? TOOL_RULES : "Do not call tools for this turn.",
    input.turnIndex > 1
      ? "This is a continuation. Improve the work using the earlier draft and the reviewer's note. Do not repeat the earlier draft unchanged."
      : "",
    input.directive,
    input.corrections ?? "",
    "Write the finished result now.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildVisualPrompt(input: {
  plan: V6Plan;
  evidence: V6Evidence;
  userName?: string;
  corrections?: string;
}): string {
  return [
    CORE,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    `Skill: ${input.plan.skill.label}. ${input.plan.skill.instructions}`,
    input.evidence.notes
      ? "Use only data from the conversation and the supplied notes. Label illustrative numbers as illustrative. Never invent a live figure or a source."
      : "Use only data from the conversation. Label illustrative numbers as illustrative. Never invent a live figure or a source.",
    evidenceBlock(input.evidence),
    VISUAL_JSON_PROMPT,
    input.corrections ?? "",
    "Return only the JSON object. No Markdown, no prose, no second draft.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function trimHistory(messages: ChatTurnMessage[]): ChatTurnMessage[] {
  const budget = v6HistoryChars();
  const kept: ChatTurnMessage[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0 && used < budget; index -= 1) {
    const message = messages[index];
    const remaining = budget - used;
    const content = message.content.slice(0, Math.min(8_000, remaining));
    if (!content.trim()) continue;
    kept.unshift({ role: message.role, content });
    used += content.length;
  }
  return kept;
}

export function turnMaxTokens(plan: V6Plan): number {
  return v6MaxTokens(plan);
}
