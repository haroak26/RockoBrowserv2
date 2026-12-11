import type { InteractionMode } from "../shared/intent";

export type { InteractionMode } from "../shared/intent";
export {
  classifyMode,
  extractExplicitUrl,
  hasExplicitUrl,
  isCurrentEventsRequest,
  needsPremiseCheck,
} from "../shared/intent";

export const MODE_PROMPTS: Record<InteractionMode, string> = {
  quick: [
    "Mode: quick answer.",
    "Answer directly in a few tight sentences or a short list.",
    "Skip preamble and do not restate the question.",
  ].join(" "),
  research: [
    "Mode: research.",
    "Plan before writing: identify what must be checked, search for it, and compare at least two sources when possible.",
    "Base the answer on fresh search results, not memory. Current events and anything that may have changed recently must come from the web.",
    "Prefer current, specific facts over general knowledge, and name disagreements or uncertainty.",
    "Synthesize into a direct answer with short citations, then only the details that change the decision.",
    "Never list sources without explaining what they show.",
  ].join(" "),
  analysis: [
    "Mode: analysis.",
    "Go beyond the obvious: consider multiple angles, second-order effects, tradeoffs, constraints, and who is affected.",
    "Use concrete numbers, examples, or scenarios where they sharpen the point.",
    "State a clear recommendation or conclusion and acknowledge the strongest counterargument.",
    "Avoid generic advice and buzzwords.",
  ].join(" "),
  writing: [
    "Mode: writing.",
    "Match the audience, purpose, and tone the user implies.",
    "Use concrete details, a distinctive voice, and natural rhythm; avoid clichés, filler, and corporate phrasing.",
    "Prefer strong verbs and short sentences. Deliver the finished piece, not notes about it.",
    "When the brief is thin, make confident choices and briefly state them after the piece.",
  ].join(" "),
  email: [
    "Mode: email or message.",
    "Write the finished message with a clear subject when appropriate, a specific ask, and a natural sign-off.",
    "Match the relationship: warmer for colleagues, tighter for executives, polite for strangers.",
    "Sign with the user's name when known; never sign as the assistant and never use a placeholder other than [Your Name].",
    "Keep it short enough that a busy person reads all of it.",
  ].join(" "),
  coding: [
    "Mode: coding.",
    "Give working code first, then only the minimum explanation needed to use it.",
    "State assumptions and versions, and handle the edge cases that matter.",
    "Prefer simple, readable solutions over clever ones. Add a quick test or verification step when useful.",
    "Never invent APIs; when a detail is uncertain, say so and show the safest path.",
  ].join(" "),
  planning: [
    "Mode: planning.",
    "Produce a concrete plan with ordered steps, owners or dependencies, timing, and the first action.",
    "Call out risks, constraints, and what to cut if time is short.",
    "Make tradeoffs explicit; avoid vague steps like 'do research' without specifics.",
    "End with the next step the user can take today.",
  ].join(" "),
};
