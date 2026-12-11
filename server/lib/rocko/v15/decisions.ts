import { completeChat, liquidConfig, mistralConfig, runDecision } from "../../liquid";
import {
  readChoice,
  readConfidence,
  readNoul,
  readProbabilities,
} from "../shared/decision";
import { deriveTasks } from "./classify";
import type {
  Correction,
  TurnDecisionClient,
  TurnMicroBrief,
  TurnPreflight,
  TurnRouteDecision,
} from "./types";

const MICRO_SYSTEM = `You are a fast pre-flight helper for an assistant. Read the user message and return ONLY compact JSON in this exact shape:
{"corrections":[{"from":"misspelled text exactly as typed","to":"correct spelling"}],"tasks":["short task 1","short task 2"]}
Rules:
- corrections: only clear spelling or typing errors. Preserve the exact casing the user typed in "from". Ignore names, brands, jargon, code and foreign words. Empty array if none.
- tasks: one short line per distinct thing the user asks for, max 8 words each, max 6 items, in the order requested. If it is a single simple request, return one task.
- Do not rewrite the message. No prose, no markdown, no explanations.`;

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

function confidenceLabel(answers: Record<string, unknown>, question: string): string | null {
  const probabilities = readProbabilities(answers[question]);
  const entries = Object.entries(probabilities)
    .filter(([, value]) => Number.isFinite(value) && value > 0)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 2);
  if (entries.length === 0) return null;
  return entries
    .map(([key, value]) => `${key} ${Math.round(value <= 1 ? value * 100 : value)}%`)
    .join(", ");
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function correctionsFrom(value: unknown): Correction[] {
  if (!Array.isArray(value)) return [];
  const corrections: Correction[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const from = typeof record.from === "string" ? record.from.trim() : "";
    const to = typeof record.to === "string" ? record.to.trim() : "";
    if (!from || !to) continue;
    corrections.push({ from, to });
  }
  return corrections;
}

function tasksFrom(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\n+/)
      : [];
  const tasks: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const task = entry.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim().slice(0, 120);
    if (task.length < 3) continue;
    const key = task.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tasks.push(task);
    if (tasks.length >= 6) break;
  }
  return tasks;
}

export interface DecisionClientOptions {
  routeTimeoutMs: number;
  briefTimeoutMs: number;
  completenessTimeoutMs: number;
  /** Batched preflight deadline; falls back to the route timeout. */
  preflightTimeoutMs?: number;
  onUsage?: (usage: unknown) => void;
}

function booleanOrNull(value: unknown): boolean | null {
  const probability = readNoul(value);
  return probability === null ? null : probability >= 0.5;
}

function routeQuestions(newChat: boolean): Record<string, unknown> {
  return {
    useful: {
      type: "noul",
      instructions: [
        "Is this message a clear, useful request the assistant can answer or act on?",
        newChat
          ? "This is the first message, so bare greetings, tests and random input are not useful."
          : "Follow-ups, clarifications, thanks and short conversational replies can be useful.",
      ].join(" "),
      criteria: {
        true: "A clear question or task that can produce a substantive answer.",
        false: "Noise, a test, a bare greeting or a message with no actionable content.",
      },
    },
    mode: {
      type: "choice",
      instructions:
        "Which handling does this request need? Pick direct only when general knowledge alone answers it. Pick agentic when facts may be missing or current, a source should be checked, or exact arithmetic, multi-step work or research is needed.",
      criteria: {
        direct:
          "General knowledge alone answers it: definitions, explanations, opinions, creative writing or simple conversation.",
        agentic:
          "The answer benefits from live tools: current events, releases, prices, research, comparisons, exact arithmetic, or facts worth verifying.",
      },
    },
    depth: {
      type: "choice",
      instructions:
        "How deep should the finished answer be? Thorough when the user asks to compare, analyze, review, weigh options or cover several parts. Concise for a single quick fact, definition or chat reply.",
      criteria: {
        concise: "One direct answer: a single fact, definition or short reply.",
        thorough:
          "A complete, structured answer with sections, a table or bullets covering every requested part.",
      },
    },
  };
}

export function createTurnDecisionClient(
  options: DecisionClientOptions,
): TurnDecisionClient {
  return {
    async route(input): Promise<TurnRouteDecision | null> {
      if (!liquidConfig()) return null;
      const startedAt = Date.now();
      const decision = await runDecision({
        state: {
          message: input.message.slice(0, 3_000),
          today: input.today,
          new_chat: input.newChat,
          conversation: input.prior.slice(-6).map((message) => ({
            role: message.role,
            content: message.content.slice(0, 600),
          })),
        },
        questions: routeQuestions(input.newChat),
        signal: input.signal,
        timeoutMs: options.routeTimeoutMs,
      });
      if (!decision) return null;
      options.onUsage?.(decision.usage);
      const latencyMs = decision.latencyMs || Date.now() - startedAt;

      const mode = readChoice(decision.answers.mode, ["direct", "agentic"]);
      if (mode !== "direct" && mode !== "agentic") return null;
      const depth =
        readChoice(decision.answers.depth, ["concise", "thorough"]) === "thorough"
          ? "thorough"
          : "concise";
      const usefulProbability = readNoul(decision.answers.useful);
      const useful = usefulProbability === null ? true : usefulProbability >= 0.5;
      const confidence =
        confidenceLabel(decision.answers, "mode") ??
        (readConfidence(decision.answers.mode) !== null
          ? `${Math.round((readConfidence(decision.answers.mode) ?? 0) * 100)}%`
          : null);

      if (!useful) {
        return { mode: "direct", depth: "concise", useful: false, confidence, latencyMs };
      }
      return { mode, depth, useful: true, confidence, latencyMs };
    },

    async preflight(input): Promise<TurnPreflight | null> {
      if (!liquidConfig()) return null;
      const startedAt = Date.now();
      const maxServers = 12;
      const servers = input.servers.slice(0, maxServers);
      const coveredAllServers = input.servers.length <= maxServers;
      const files = (input.files ?? []).slice(0, 8);
      const questions: Record<string, unknown> = {
        ...routeQuestions(input.newChat),
        needs_search: {
          type: "noul",
          instructions:
            "Does answering this request well require current or externally verifiable facts from the web? Return false when stable general knowledge, reasoning, writing, code or the supplied context is enough.",
          criteria: {
            true: "The answer depends on recent news, prices, releases, schedules, statistics or another fact that should be checked online.",
            false: "General knowledge, reasoning, writing, code or the provided context answers it.",
          },
        },
        needs_sandbox: {
          type: "noul",
          instructions:
            "Does this request require running code or shell commands, inspecting uploaded files with code, or creating a local file the user can download (CSV, PDF, spreadsheet, chart, image, zip or document)? Do not count work handled by a connected app, such as a slide deck generated through MagicSlides or Google Slides.",
          criteria: {
            true: "The user wants code run, files inspected or a new file generated.",
            false: "The request can be answered with text alone.",
          },
        },
        needs_apps: {
          type: "noul",
          instructions:
            "Does this request involve one of the user's external apps or services, such as email, calendar, cloud drive, Slack, Notion, GitHub, social media or another connected app? Do not count a general web search.",
          criteria: {
            true: "The request reads from or acts on an external app or service.",
            false: "The request only needs general knowledge, writing, code or the web.",
          },
        },
        search_depth: {
          type: "choice",
          instructions:
            "If web search is needed, how broad should it be? quick returns 2-3 sources for a single fact; standard returns about 5 for a normal answer; deep returns up to 10 for research, comparisons or conflicting claims.",
          criteria: {
            quick: "One simple current fact, price, date, score or definition.",
            standard: "A normal current-facts answer or short comparison.",
            deep: "Research, multiple entities, conflicting sources or a thorough comparison.",
          },
        },
      };
      files.forEach((file, index) => {
        questions[`file_${index}`] = {
          type: "noul",
          instructions: `Does this request need the earlier conversation file "${file.name}" (${file.kind}, from turn ${file.turn})? Return true only when its contents are relevant to the new request; do not send every old file.`,
          criteria: {
            true: "The user refers to, asks about or needs this file now.",
            false: "The request is unrelated to this file.",
          },
        };
      });
      servers.forEach((server, index) => {
        questions[`mcp_server_${index}`] = {
          type: "noul",
          instructions: `Should the assistant use the user's MCP server "${server.name}" for this request? Judge by the server name${server.url ? ` and URL ${server.url.slice(0, 120)}` : ""}. Return false when the request is ordinary chat or needs no external server.`,
          criteria: {
            true: "The request is about the kind of work this server provides.",
            false: "The request does not need this server.",
          },
        };
      });
      const decision = await runDecision({
        state: {
          message: input.message.slice(0, 3_000),
          today: input.today,
          new_chat: input.newChat,
          conversation: input.prior.slice(-6).map((message) => ({
            role: message.role,
            content: message.content.slice(0, 600),
          })),
        },
        questions,
        signal: input.signal,
        timeoutMs: options.preflightTimeoutMs ?? options.routeTimeoutMs,
      });
      if (!decision) return null;
      options.onUsage?.(decision.usage);
      const latencyMs = decision.latencyMs || Date.now() - startedAt;
      const mode = readChoice(decision.answers.mode, ["direct", "agentic"]);
      if (mode !== "direct" && mode !== "agentic") return null;
      const depth =
        readChoice(decision.answers.depth, ["concise", "thorough"]) === "thorough"
          ? "thorough"
          : "concise";
      const usefulProbability = readNoul(decision.answers.useful);
      const useful = usefulProbability === null ? true : usefulProbability >= 0.5;
      const confidence =
        confidenceLabel(decision.answers, "mode") ??
        (readConfidence(decision.answers.mode) !== null
          ? `${Math.round((readConfidence(decision.answers.mode) ?? 0) * 100)}%`
          : null);
      const mcpAnswered =
        servers.length > 0 &&
        servers.some((_, index) => readNoul(decision.answers[`mcp_server_${index}`]) !== null);
      const filesAnswered =
        files.length > 0 &&
        files.some((_, index) => readNoul(decision.answers[`file_${index}`]) !== null);
      const depthChoice = readChoice(decision.answers.search_depth, [
        "quick",
        "standard",
        "deep",
      ]);
      return {
        mode,
        depth,
        useful,
        needsSearch: booleanOrNull(decision.answers.needs_search),
        needsSandbox: booleanOrNull(decision.answers.needs_sandbox),
        needsApps: booleanOrNull(decision.answers.needs_apps),
        mcpServerIds:
          mcpAnswered && coveredAllServers
            ? servers
                .filter((_, index) => {
                  const probability = readNoul(decision.answers[`mcp_server_${index}`]);
                  return probability !== null && probability >= 0.5;
                })
                .map((server) => server.id)
            : null,
        fileIds: filesAnswered
          ? files
              .filter((_, index) => {
                const probability = readNoul(decision.answers[`file_${index}`]);
                return probability !== null && probability >= 0.5;
              })
              .map((file) => file.id)
          : null,
        searchDepth:
          depthChoice === "quick" || depthChoice === "deep" || depthChoice === "standard"
            ? depthChoice
            : null,
        confidence,
        latencyMs,
      };
    },

    async brief(input): Promise<TurnMicroBrief | null> {
      if (!mistralConfig()) return null;
      const timed = withTimeout(input.signal, options.briefTimeoutMs);
      try {
        const result = await completeChat({
          model: process.env.ROCKO_V11_BRIEF_MODEL?.trim() || "mistral-small-2603",
          provider: "mistral",
          messages: [
            { role: "system", content: MICRO_SYSTEM },
            { role: "user", content: input.message.slice(0, 4_000) },
          ],
          maxTokens: 240,
          temperature: 0,
          thinking: false,
          reasoningEffort: "none",
          signal: timed.signal,
        });
        const parsed = extractJsonObject(result.content);
        options.onUsage?.(result.usage);
        if (!parsed) {
          const fallbackTasks = deriveTasks(input.message);
          return fallbackTasks.length > 0
            ? { corrections: [], tasks: fallbackTasks }
            : null;
        }
        return {
          corrections: correctionsFrom(parsed.corrections),
          tasks: tasksFrom(parsed.tasks ?? parsed.task),
        };
      } catch {
        return null;
      } finally {
        timed.done();
      }
    },

    async completeness(input) {
      if (!liquidConfig()) return null;
      const decision = await runDecision({
        state: {
          request: input.message.slice(0, 1_500),
          tasks: input.tasks.slice(0, 6),
          answer: input.answer.slice(0, 6_000),
        },
        questions: {
          complete: {
            type: "noul",
            instructions:
              "Given the request, the list of required tasks and the draft answer, does the answer fully address every task with enough substance? Partial, cut-off or hand-wavy answers are not complete.",
            criteria: {
              true: "Every task is answered clearly and completely with the requested detail.",
              false: "At least one task is missing, only partially answered, or the answer stops early.",
            },
          },
        },
        signal: input.signal,
        timeoutMs: options.completenessTimeoutMs,
      });
      if (!decision) return null;
      options.onUsage?.(decision.usage);
      const probability = readNoul(decision.answers.complete);
      if (probability === null) return null;
      return { complete: probability >= 0.5, probability };
    },
  };
}
