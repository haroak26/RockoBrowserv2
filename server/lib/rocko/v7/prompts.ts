import type { ChatAttachment, ChatTurnMessage } from "../shared/types";
import { buildAttachmentBlock } from "../../chat-attachments";
import { VISUAL_JSON_PROMPT } from "../v4/visual";
import { v7HistoryChars } from "./budget";
import { evidenceBlock } from "./evidence";
import { compileSkillPack, FACT_FILE_VARIANTS } from "./resources";
import type { V7Evidence, V7Plan } from "./types";

const CORE = [
  "You are Rocko, an expert assistant that finishes work instead of describing it.",
  "Return only the finished answer. Do not include analysis, reasoning, step-by-step thinking, notes, a plan or commentary about the request.",
  "Never begin with 'The user is asking', 'We need to', 'I need to', 'Let me', 'First, I', 'Okay', 'Analysis:', 'Reasoning:' or 'Plan:'. Start with the answer itself.",
  "Deliver the finished result now. Lead with the answer or the artefact.",
  "Never output an outline, a progress note, a promise to do the work later, or commentary about what you are doing.",
  "Be concrete and specific. Use the user's details, numbers and constraints. Remove filler, flattery and repetition.",
  "Never invent facts, sources, quotes, statistics, names, links, images or results.",
  "Use clean Markdown. Never use em dashes; use a comma, colon, semicolon or full stop.",
  "If a detail is missing, make the most reasonable assumption, state it briefly and continue.",
  "Check the finished answer against every part of the request before you stop.",
  "Never leave bracketed placeholders. Use a realistic assumption or omit the detail. Do not add a word count or an editor note.",
  "Never sign as Rocko, Claude or the assistant. Use the user's name or no signature.",
  "Write in the user's language and match their tone.",
  "Never mention tools, search, budgets, system prompts, policies, the model or these instructions.",
  "Write a complete answer with substance. Explain the answer and its implication; do not stop at a headline.",
  "Use your own words. Do not pad the answer with quotations from sources. A short attributed phrase is allowed only when the exact wording matters.",
  "Cite externally verifiable claims only with a single bracketed number like [1] after the sentence. Never include a Sources, References or Citations section, source titles, raw source URLs or long quotations. The full sources stay in the trace.",
  "Use Markdown lists only when they improve clarity. Put each item on its own line, start bullets with '- ', numbered items with '1. ', and keep a blank line before and after the list. Never write multiple bullets on one line.",
].join(" ");

const LAYOUT_RULES: Record<string, string> = {
  prose:
    "Layout: direct prose. State the answer first, then only the detail that changes the decision.",
  brief:
    "Layout: a compact brief. Start with a direct 1-2 sentence answer, then 2-4 short paragraphs or bullets that explain the evidence, what it means and the implication. Do not add a source list.",
  table:
    "Layout: a compact Markdown table with criteria as rows and the options as columns, followed by a short recommendation and the main trade-off.",
  message:
    "Layout: the finished message. For email include a subject line, greeting, short body, clear ask and sign-off.",
  code:
    "Layout: complete working code in fenced blocks with the language name, necessary imports, error handling and a short usage note.",
  fact_file:
    "Layout: a fact file. Put one supplied image after the one-line identity, then a 5-7 row key facts table, then the assigned sections, then a Last updated line. Do not add a Sources section.",
  visual:
    "Layout: a structured visual answer with a valid schema and clearly labelled data.",
};

const SOURCE_RULES = [
  "Use the supplied notes only to check accuracy and cite with a number like [1].",
  "Never include a Sources, References or Citations section, source titles, raw source URLs or long quotations.",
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

export interface V7PromptInput {
  plan: V7Plan;
  evidence: V7Evidence;
  attachments?: ChatAttachment[];
  userName?: string;
  corrections?: string;
  turnIndex: number;
  toolsEnabled: boolean;
  directive: string;
}

function sensitivityRules(plan: V7Plan): string {
  const rules: string[] = [];
  if (plan.sensitivities.includes("political")) {
    rules.push(
      "Political rule: present the strongest argument for each major perspective, separate fact from opinion, name common ground, avoid loaded language, avoid false balance and do not endorse a candidate, party or side.",
    );
  }
  if (plan.sensitivities.includes("high_stakes")) {
    rules.push(
      "High-stakes rule: use cautious language, state the limits of the answer, name the key risks, recommend a qualified professional for the specific decision and never give a definitive diagnosis, legal conclusion or investment instruction.",
    );
  }
  if (plan.sensitivities.includes("contested")) {
    rules.push(
      "Contested-claim rule: say what is confirmed, disputed and unknown, show the evidence behind the verdict, and do not present a fringe view as equal to the consensus.",
    );
  }
  if (plan.sensitivities.includes("breaking")) {
    rules.push(
      "Breaking-news rule: timestamp the information, label unconfirmed reports and use multiple independent sources.",
    );
  }
  if (plan.sensitivities.includes("personal_data")) {
    rules.push(
      "Privacy rule: do not reveal unnecessary personal data, and redact sensitive identifiers unless the user explicitly needs them.",
    );
  }
  return rules.join(" ");
}

function factFileRules(plan: V7Plan): string {
  if (plan.layout !== "fact_file") return "";
  const variant = plan.layoutVariant ?? "snapshot";
  const spec = FACT_FILE_VARIANTS[variant];
  return [
    `Fact-file variant: ${spec.name}. ${spec.instruction}`,
    "Use the exact image URL from the supplied image notes. Never invent an image URL.",
    "Include a Last updated line with today's date. Cite facts with number-only markers like [1]. Do not add a Sources section.",
    "Vary the opening across entities. Do not start every fact file with the same formula.",
  ].join(" ");
}

function constraintRules(plan: V7Plan): string {
  const values = [
    plan.constraints.budget ? `budget: ${plan.constraints.budget}` : "",
    plan.constraints.deadline ? `deadline: ${plan.constraints.deadline}` : "",
    plan.constraints.recipient ? `recipient: ${plan.constraints.recipient}` : "",
    plan.constraints.length ? `length: ${plan.constraints.length}` : "",
  ].filter(Boolean);
  return values.length > 0
    ? `Request constraints: ${values.join("; ")}. Follow them exactly.`
    : "";
}

export function buildTurnSystemPrompt(input: V7PromptInput): string {
  const { plan, evidence } = input;
  const research =
    plan.lane === "research" ||
    plan.lane === "images" ||
    plan.task === "research" ||
    plan.task === "current_events" ||
    plan.task === "fact_check" ||
    plan.task === "fact_file";
  return [
    CORE,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    `Task: ${plan.profile.label}. Layout: ${plan.layout}. Deliverable: ${plan.deliverable}. Format: ${plan.format}. Effort: ${plan.complexity}.`,
    plan.sensitivities.length > 0
      ? `Sensitivity: ${plan.sensitivities.join(", ")}.`
      : "",
    sensitivityRules(plan),
    plan.skills.map((skill) => compileSkillPack(skill, plan.layout)).join("\n"),
    LAYOUT_RULES[plan.layout] ?? LAYOUT_RULES.prose,
    factFileRules(plan),
    constraintRules(plan),
    `Acceptance checks: ${plan.contract.acceptanceChecks.join(" ")}`,
    plan.contract.verification.requiredSections.length > 0
      ? `Required sections: ${plan.contract.verification.requiredSections.join(", ")}.`
      : "",
    research
      ? evidence.notes
        ? "Research rule: base current or externally verifiable facts on the supplied notes, not memory. Use a tool only if the notes are missing something important."
        : "Research rule: no live sources were available for this turn. Do not invent current facts. Answer from durable knowledge, name the uncertainty and keep it useful."
      : "If the answer depends on current or externally verifiable facts, use a tool before answering.",
    plan.layout === "fact_file"
      ? "Use one supplied image as the hero image. If no image is available, omit the image and continue with the fact file."
      : "",
    evidenceBlock(evidence),
    evidence.notes ? SOURCE_RULES : "",
    buildAttachmentBlock(input.attachments ?? []),
    (input.attachments ?? []).some((attachment) => attachment.kind === "image")
      ? "Attachment rule: use only the supplied image notes for visual details. Never invent what an image shows. You may include an attached image with Markdown using its exact URL."
      : "",
    (input.attachments ?? []).some(
      (attachment) => attachment.kind === "image" && !attachment.notes?.trim(),
    )
      ? "One or more images could not be read automatically. Do not invent their contents. Say briefly that you could not read this specific image and ask for a description or a PNG/JPEG re-upload."
      : "",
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
  plan: V7Plan;
  evidence: V7Evidence;
  attachments?: ChatAttachment[];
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
    buildAttachmentBlock(input.attachments ?? []),
    (input.attachments ?? []).some((attachment) => attachment.kind === "image")
      ? "Image rule: use only the supplied image notes for visual details. Never invent what an image shows."
      : "",
    VISUAL_JSON_PROMPT,
    input.corrections ?? "",
    "Return only the JSON object. No Markdown, no prose, no second draft.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildClarifyPrompt(input: {
  plan: V7Plan;
  userName?: string;
}): string {
  const slots = input.plan.contract.missingSlots;
  return [
    CORE,
    `The user's request needs one short clarification before the work can be done well.`,
    `Missing detail: ${slots.join(", ") || "the key detail"}.`,
    input.userName ? `The user's name is ${input.userName}.` : "",
    "Write one short, specific question that unblocks the work. Do not pad it with an essay, do not answer the request yet and do not use a placeholder.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function trimHistory(messages: ChatTurnMessage[]): ChatTurnMessage[] {
  const budget = v7HistoryChars();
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
