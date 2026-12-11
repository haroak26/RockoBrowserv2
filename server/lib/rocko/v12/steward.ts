import { completeChat } from "../../liquid";
import type { SourceRef } from "../v11/engine/types";
import type { V12Task } from "./contracts";
import {
  parseContextReview,
  renderLedger,
  type V12ContextReview,
  type V12Ledger,
} from "./context";

export interface V12ToolNote {
  name: string;
  status: "done" | "error";
  summary?: string;
  content?: string;
}

export interface V12StewardResult {
  review: V12ContextReview | null;
  called: boolean;
}

export interface V12Steward {
  reviewStep(input: {
    task: V12Task;
    turn: number;
    nextTask?: V12Task;
    findings: string;
    sources: SourceRef[];
    sourceOffset?: number;
    toolLog: V12ToolNote[];
    ledger: V12Ledger;
    signal: AbortSignal;
  }): Promise<V12StewardResult>;
}

const SYSTEM = `You are Rocko's context steward. After each stage of a multi-step task you maintain the running context ledger and write the short progress commentary the user sees before the next stage.

Return ONLY compact JSON:
{"summary":"1-2 sentences","facts":["atomic grounded fact"],"entities":["named entity"],"open":["missing fact"],"on_task":true,"next":"short next action","commentary":"2-3 natural sentences"}

Rules:
- summary: what this stage established, plainly. No process notes, no next-step talk.
- facts: only what the findings explicitly support. Keep names, dates, numbers, versions, prices and [n] citation markers exactly. One fact per item. Never infer, predict or add background knowledge. In an analysis stage, a supported comparison is allowed as one fact.
- entities: the named companies, products, people, places and versions the final answer must spell consistently. Use the exact spelling from the findings.
- open: facts this stage needed but did not establish. Empty when nothing is missing.
- on_task: false when the findings answer a later stage, contain a final recommendation, drift to another subject, or are mostly reasoning/planning instead of this stage's output.
- next: one short sentence naming the next useful action for this task.
- commentary: 2-3 sentences, 35-80 words, addressed to the user. The first 1-2 sentences must state the concrete result just found: actual names, dates, numbers, prices or what a tool returned. The last sentence must say what you are doing next. For a search stage, name what the sources establish rather than counting them. For an action or MCP stage, say what the action actually returned or changed. For a thin result, say what is still unverified and how you will check it. Never say "found N sources", "gathered information", "the findings", "this step", "the task" or mention the plan, harness, tools by internal name, step numbers or a final recommendation. No bullets, headings, citations, URLs or Markdown.
- If the stage produced nothing useful, write one honest sentence about what failed and one about the next attempt, and leave facts empty.
- Do not answer the original request and do not write the final answer.`;

function withTimeout(
  parent: AbortSignal,
  ms: number,
): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), Math.max(1, ms));
  timer.unref?.();
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", abort);
    },
  };
}

function sourceLines(sources: SourceRef[], offset = 0): string[] {
  return sources.slice(0, 8).map((source, index) => {
    const excerpt = (source.excerpt ?? "").replace(/\s+/g, " ").trim().slice(0, 360);
    return [
      `[${offset + index + 1}] ${source.title || source.url}`,
      source.publishDate ? `published ${source.publishDate}` : "",
      excerpt,
    ]
      .filter(Boolean)
      .join(" — ");
  });
}

function toolLines(toolLog: V12ToolNote[]): string[] {
  return toolLog.slice(-10).map((tool) => {
    const internal = /^(?:web_search|read_page|fetch_url|calculator)$/i.test(tool.name);
    const detail =
      tool.content && !internal
        ? ` — ${tool.content.replace(/\s+/g, " ").trim().slice(0, 600)}`
        : "";
    return `${tool.name} ${tool.status}${tool.summary ? `: ${tool.summary}` : ""}${detail}`.slice(
      0,
      900,
    );
  });
}

export function createContextSteward(options: {
  model: string;
  timeoutMs: number;
  enabled: boolean;
  onUsage?: (usage: unknown) => void;
  log?: (line: string) => void;
}): V12Steward {
  return {
    async reviewStep(input): Promise<V12StewardResult> {
      if (!options.enabled) return { review: null, called: false };
      if (input.signal.aborted) return { review: null, called: false };
      const timed = withTimeout(input.signal, options.timeoutMs);
      try {
        const payload = {
          original_request: input.ledger.objective.slice(0, 1200),
          current_stage: {
            kind: input.task.kind,
            goal: input.task.goal,
            final: input.task.final,
          },
          next_stage: input.nextTask
            ? { kind: input.nextTask.kind, goal: input.nextTask.goal }
            : null,
          findings: input.findings.slice(0, 7_000) || "(no written findings)",
          sources: sourceLines(input.sources, input.sourceOffset ?? 0),
          tools: toolLines(input.toolLog),
          ledger: renderLedger(input.ledger, {
            ...(input.nextTask ? { nextTask: input.nextTask } : {}),
            budgetChars: 2_200,
            includeAllFacts: false,
          }),
        };
        const result = await completeChat({
          model: options.model,
          provider: "mistral",
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: JSON.stringify(payload) },
          ],
          maxTokens: 700,
          temperature: 0.2,
          reasoningEffort: "none",
          signal: timed.signal,
        });
        options.onUsage?.(result.usage);
        const review = parseContextReview(result.content);
        if (!review) options.log?.("steward returned no usable review");
        return { review, called: true };
      } catch (error) {
        options.log?.(
          `steward failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        return { review: null, called: true };
      } finally {
        timed.done();
      }
    },
  };
}
