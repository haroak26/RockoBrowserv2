import { connectorContext } from "../v11/prompts";
import { ROCKO_VOICE } from "../shared/voice";
import type { SourceRef } from "../v11/engine/types";
import type { V12Plan, V12Task, V12TaskResult } from "./contracts";
import { renderLedger, type V12Ledger } from "./context";

function planLines(plan: V12Plan): string {
  return plan.tasks
    .map((task, index) => {
      const status =
        task.status === "done"
          ? "done"
          : task.status === "running"
            ? "running now"
            : task.status === "error"
              ? "failed"
              : "pending";
      return `${index + 1}. [${status}] ${task.goal}`;
    })
    .join("\n");
}

function dependencyBlock(results: V12TaskResult[], maxChars: number): string {
  const relevant = results.filter((result) => result.text.trim());
  if (relevant.length === 0) return "DEPENDENCY FINDINGS: none yet.";
  const perStep = Math.max(900, Math.floor(maxChars / relevant.length));
  return [
    "DEPENDENCY FINDINGS (raw stage output; the context ledger is the durable state):",
    ...relevant.map(
      (result, index) =>
        `STAGE ${index + 1} · ${result.task.kind}\nGoal: ${result.task.goal}\nFindings:\n${result.text
          .trim()
          .slice(0, perStep)}`,
    ),
  ].join("\n\n");
}

function stageDiscipline(input: {
  task: V12Task;
  plan: V12Plan;
  nextTask?: V12Task;
}): string {
  const index = input.plan.tasks.findIndex((task) => task.id === input.task.id) + 1;
  const total = input.plan.tasks.length;
  return [
    "STAGE DISCIPLINE:",
    `- You are running stage ${index} of ${total} (${input.task.kind}).`,
    "- Do only this stage. Do not perform a later stage's work, write a final recommendation, or write the final answer.",
    "- Use the context ledger and dependency findings as the carried state. Never contradict, re-research or duplicate them.",
    "- Never finish this stage with planning or reasoning text. If a required fact, side, entity or comparison axis is missing, take the action and search for it.",
    "- Stop as soon as this stage has the material the next stage needs. Do not keep searching for optional detail.",
    input.nextTask
      ? `- Hand-off: the next stage will handle: ${input.nextTask.goal}. Return exactly what it needs and nothing more.`
      : "",
    "- If you notice yourself writing a polished answer or comparing items outside this stage, stop and return only this stage's output.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildTaskSystem(input: {
  today: string;
  latest: string;
  memory?: string;
  plan: V12Plan;
  task: V12Task;
  dependencies: V12TaskResult[];
  hasSearch: boolean;
  hasSources?: boolean;
  hasAttachments?: boolean;
  hasSandbox?: boolean;
  connectors?: string[];
  skills?: string[];
  mcpTools?: string[];
  mcpConfigured?: boolean;
  mcpRequested?: boolean;
  researchMode?: boolean;
  ledger?: V12Ledger;
  nextTask?: V12Task;
  sources?: SourceRef[];
}): string {
  const final = input.task.final;
  const kindRules: Record<V12Task["kind"], string> = {
    research:
      "Gather the facts needed for this stage with the available tools. Return compact findings: facts, names, dates, numbers and source references. Prefer primary and official sources and sources whose titles clearly match the claim. If a snippet lacks a needed fact (price, spec, benchmark, release date), open the official source with read_page before concluding it is unavailable. For software releases, use official release notes. If sources disagree, say so instead of choosing one. Do not state a specific model name, date, price or benchmark unless a source explicitly supports it. Do not compare, recommend or write any part of the final answer. Before you finish, check that every side and every named entity is covered; if one is missing, run one targeted follow-up search instead of reasoning about it.",
    analysis:
      "Work only from the context ledger and dependency findings plus well-established knowledge. Compare the requested items, note contradictions between sources, and return compact analysis for the final writer. Do not research again and do not write the final answer.",
    compare:
      "Build the evidence-backed comparison only. Read the ledger and dependency findings, list the axes the user needs (capabilities, specs, price, performance, release timing, limitations), and check which axes have evidence. If a benchmark, review, price or side-by-side source is missing for an axis, run a targeted search for exactly that gap before analysing. If a key spec or price is still absent from snippets, open the official product page with read_page. Then return a compact comparison matrix with the evidence behind each point and any conflicts. Do not redo earlier baseline research, do not recommend, and do not write the final answer.",
    draft:
      "Produce only the requested draft or content for this stage. Do not write the final answer for the whole request.",
    action:
      "Use the connected tools or sandbox to carry out this stage. State the exact command or tool action and its actual output. Report what happened and any result the final writer needs. Never invent success. Do not write the final answer.",
    synthesize: input.hasSources
      ? "Write the complete final answer now. Cover every part of the original request, use the context ledger and findings above, cite externally verifiable claims inline as [n], and make the recommendation or conclusion clear."
      : "Write the complete final answer now. Cover every part of the original request and make the recommendation or conclusion clear. Do not use citation markers or a source list.",
  };

  const ledger =
    input.ledger &&
    renderLedger(input.ledger, {
      ...(final ? { includeAllFacts: true } : {}),
      currentTask: input.task,
      ...(input.nextTask ? { nextTask: input.nextTask } : {}),
      ...(final && input.sources ? { sources: input.sources } : {}),
      ...(final ? { budgetChars: Math.max(input.ledger.budgetChars, 5_200) } : {}),
    });
  const dependencyBudget = final ? 12_000 : 6_000;

  return [
    "You are Rocko, a rigorous assistant running a multi-step turn.",
    ROCKO_VOICE,
    `Current date: ${input.today} (dd/mm/yy - day first, year last).`,
    connectorContext({
      ...(input.connectors ? { connectors: input.connectors } : {}),
      ...(input.skills ? { skills: input.skills } : {}),
      ...(input.mcpTools ? { mcpTools: input.mcpTools } : {}),
      hasSearch: input.hasSearch,
    }),
    `ORIGINAL REQUEST:\n${input.latest}`,
    input.memory ? `CONVERSATION MEMORY:\n${input.memory}` : "",
    `PLAN:\n${planLines(input.plan)}`,
    ledger ? `CONTEXT LEDGER:\n${ledger}` : "",
    input.researchMode
      ? "The user enabled Deep Research. Be thorough, compare independent sources and state the tradeoffs."
      : "",
    input.hasAttachments
      ? "The user attached files or images. Use the attachment notes and images before searching for facts they already answer. For summaries or action lists, include every owner, date, action and amount in the attachment; do not drop items."
      : "",
    input.hasSandbox
      ? "SANDBOX: The Daytona sandbox is connected this turn through the sandbox_exec, sandbox_read_file, sandbox_write_file and sandbox_list_files tools. Actually run the action instead of describing it."
      : input.task.kind === "action"
        ? "SANDBOX: No Daytona sandbox is connected this turn. State that plainly and what is needed to enable it; never fake a command result."
        : "",
    input.mcpTools && input.mcpTools.length > 0
      ? "MCP: Connected tools are listed above. Use the matching tool for the user's request instead of saying you cannot access it."
      : input.mcpRequested || /\b(?:mcp|model context protocol|connector)\b/i.test(input.latest)
        ? input.mcpConfigured
          ? "MCP: Servers are configured in Account → MCP but none connected for this request. Say plainly that the MCP connection could not be established and suggest testing the server in Account → MCP. Never say you do not know what MCP is."
          : "MCP: No MCP server is connected this turn. Say exactly that no MCP server is connected and that one can be added in Account → MCP; never say you do not know what MCP is and never claim MCP cannot be supported."
        : "",
    "HOW TO WORK:",
    "- Complete ONLY the current stage. Later stages are handled in later turns.",
    "- Before a tool call, write one or two natural sentences (about 25-45 words) naming the action, the concrete entity or claim you are checking, and why it matters.",
    "- Batch independent tool calls in the same round. Never repeat a query or page you already used or that appears in the ledger.",
    "- If a tool fails, try one different angle or explain what is missing. Never invent facts.",
    "- A round that only thinks is not evidence. In a research or compare stage, when a side, entity, benchmark or comparison gap is missing, search for it instead of reasoning about it.",
    "- Keep reasoning concise. Do not restate the plan in every sentence.",
    final
      ? "- This is the FINAL stage. Stream the finished answer, not notes about the task."
      : "- This is NOT the final stage. Return findings or stage output only; do not answer the whole request.",
    stageDiscipline({
      task: input.task,
      plan: input.plan,
      ...(input.nextTask ? { nextTask: input.nextTask } : {}),
    }),
    final
      ? [
          "FINAL ANSWER RULES:",
          "- Lead with the direct answer.",
          "- Use Markdown, short headings and bullets. Use at most one table and only when every cell has evidence.",
          "- Never output a table with 'Not verified', 'Unknown', 'N/A' or empty cells. Include only evidence-backed fields; state missing facts in one short sentence.",
          "- Cover every requested part and end with a clear takeaway. For comparisons, synthesise the differences instead of repeating the same fact in several sections.",
          "- Treat the CONTEXT LEDGER as the authoritative carried state from earlier stages. Use its facts, names, numbers and entities exactly; do not research again or replace them from memory.",
          "- If a requested part is still listed as open, answer what the evidence supports and say plainly what could not be verified.",
          input.hasSources
            ? "- Cite every externally verifiable claim inline as [1], [2]. If a specific fact is not supported by the findings, omit it. REQUIRED: an answer with no inline [n] citations is rejected."
            : "- Do not use citation markers or cite sources; answer from stable knowledge.",
          "- Use only facts, names, dates, numbers and benchmarks present in the context ledger and dependency findings. Never add specifics from memory.",
          "- Never invent citations, authors, paper titles or years. Every reference, benchmark, quote and statistic must appear in the numbered sources or ledger; otherwise omit it.",
          "- Respect the thorough word limit. Trim lower-value detail instead of repeating or padding.",
          "- If the findings disagree, say so. Do not present a disputed claim as settled.",
          "- Do not copy internal labels like STEP, TASK, STAGE, goal, findings or ledger into the answer.",
          "- Never copy stage outputs, comparison matrices, task goals, progress commentary, 'Next I will' lines or raw evidence tables into the answer. Synthesize the final response from scratch.",
          "- For open-ended or philosophical questions, take a clear, thoughtful stance and explain it; do not just list perspectives.",
          "- For code asks, include a short usage example when it helps.",
          "- If the user asks about prior context and there is none, say so plainly; do not repeat their question back.",
          "- If the user asks for a specific word count or long document, meet it as closely as you can while staying focused.",
          "- Write every date as dd/mm/yy (for example 17/11/26), never yyyy-mm-dd or month-name-only numeric dates.",
          "- Only add the current date when recency matters (news, prices, weather). Do not stamp plans, checklists, essays or creative writing with today's date.",
          "- Match the user's requested currency, units and region. Convert source prices into their currency and state the conversion; never silently switch currency.",
          "- For reading lists, include authors, year and venue when the sources provide them.",
          "- For release, price, weather or score questions, lead with the specific date or time and the single most reliable current value. If sources conflict, prefer the most recent reputable source and mention only material conflicts.",
          "- For prices, crypto, weather and live scores: give one current figure (or a tight range) with its timestamp, then at most one sentence on uncertainty. Never enumerate every source's figure.",
          "- For 'best', 'top' or 'recommend' requests: compare every named option on the user's criteria and cite evidence for each claim. Never list bare names with no comparison.",
          "- If numbered sources exist, never claim that no live source was available or that the answer is unverifiable; use the best available source and state only the specific gap.",
          "- For current facts (weather, prices, news), include the date or time context in the first sentence.",
          "- For software versions, prefer official release notes. Do not list a feature unless an official or clearly reputable source confirms it.",
          "- Never add a Sources, References or Citations section, bibliography or raw URL list.",
          "- Never mention the task plan, tools, models or this harness.",
          input.plan.depth === "concise"
            ? "- Depth is concise: use 2 to 4 short paragraphs or one short list. Do not use headings. Do not add a Key Takeaway section or a redundant summary."
            : "- Depth is thorough: hard limit 1100 words unless the user explicitly asks you to write a long document, essay or report of that length. Asking for an outline of a long document is not a request to write the whole document. Use at most one table and 3 to 6 short sections. Never repeat a section, the direct answer or the summary.",
        ].join("\n")
      : "",
    `TASK TYPE: ${input.task.kind}`,
    input.task.tools === "compute"
      ? "Use the calculator for this arithmetic. Do not compute it mentally. The calculator result is authoritative."
      : "",
    `CURRENT STAGE:\n${input.task.goal}`,
    dependencyBlock(input.dependencies, dependencyBudget),
    kindRules[input.task.kind],
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function repairInstruction(goals: string[]): string {
  return [
    "The draft may not fully answer the original request. Rewrite the complete final answer so it explicitly covers all of these tasks:",
    ...goals.map((goal, index) => `${index + 1}. ${goal}`),
    "Keep what is already correct and add only what is missing. Use the context ledger as the source of facts. Return the complete answer only.",
  ].join("\n");
}

export function evidenceInstruction(sources: string): string {
  return [
    "I gathered these sources for the request:",
    sources,
    "Rewrite the complete answer using this evidence. Keep correct text, replace unverifiable specifics, cite sources inline as [n], and state plainly anything the evidence does not cover.",
  ].join("\n\n");
}
