import { z } from "zod";
import type { PlannedTaskWire } from "../../shared/rockbot/events";
import type { ModelClient } from "../models/client";
import { collect } from "../models/client";
import type { RockbotConfig } from "../config";
import type { LoopCheckInput, LoopDecision, Plan, TaskOutcome } from "./planner_types";
import { routerPrompt, type PromptContext } from "../prompts/index";
import type { ToolRegistry } from "../tools/registry";

const taskSchema = z.object({
  id: z.string().trim().max(24).optional(),
  title: z.string().trim().min(1).max(90),
  depends_on: z.array(z.string()).max(8).optional(),
  tools_hint: z.array(z.string()).max(12).optional(),
  difficulty: z.enum(["easy", "normal", "hard"]).optional(),
  quiet: z.boolean().optional(),
});

const planSchema = z.object({
  needs_tools: z.boolean().optional(),
  opening: z.string().trim().max(240).optional(),
  tasks: z.array(taskSchema).max(10).optional(),
});

function compactTitle(value: string, fallback: string): string {
  const clean = value
    .replace(/\s+/g, " ")
    .replace(/^[-*•\d.\s]+/, "")
    .trim();
  if (!clean) return fallback;
  return clean[0]?.toUpperCase() + clean.slice(1);
}

function lastUserText(latest: string): string {
  return latest.replace(/\s+/g, " ").trim();
}

export interface RouterDeps {
  client: ModelClient;
  /** Optional fast chat model for the first planning attempt. */
  fastClient?: ModelClient | null;
  config: RockbotConfig;
  tools: ToolRegistry;
  signal: AbortSignal;
  onUsage?: (usage: Record<string, number> | null) => void;
}

type PlanOpeningHook = (delta: string) => void | Promise<void>;

interface OpeningScan {
  needsTools: boolean | null;
  opening: string;
  complete: boolean;
}

function decodeJsonStringPartial(raw: string): { text: string; complete: boolean } {
  let text = "";
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] as string;
    if (char !== "\\") {
      text += char;
      continue;
    }
    const next = raw[index + 1];
    if (next === undefined) return { text, complete: false };
    switch (next) {
      case '"':
      case "\\":
      case "/":
        text += next;
        index += 1;
        break;
      case "b":
        text += "\b";
        index += 1;
        break;
      case "f":
        text += "\f";
        index += 1;
        break;
      case "n":
        text += "\n";
        index += 1;
        break;
      case "r":
        text += "\r";
        index += 1;
        break;
      case "t":
        text += "\t";
        index += 1;
        break;
      case "u": {
        const hex = raw.slice(index + 2, index + 6);
        if (hex.length < 4) return { text, complete: false };
        if (!/^[0-9a-f]{4}$/i.test(hex)) {
          text += `\\u${hex}`;
          index += 5;
          break;
        }
        text += String.fromCharCode(Number.parseInt(hex, 16));
        index += 5;
        break;
      }
      default:
        text += next;
        index += 1;
        break;
    }
  }
  return { text, complete: false };
}

/** Read the growing needs_tools/opening fields without waiting for full JSON. */
export function scanPlanOpening(raw: string): OpeningScan {
  const needsMatch = /"needs_tools"\s*:\s*(true|false)/.exec(raw);
  const needsTools = needsMatch ? needsMatch[1] === "true" : null;
  const keyMatch = /"opening"\s*:\s*"/.exec(raw);
  if (!keyMatch) {
    return { needsTools, opening: "", complete: false };
  }
  const start = (keyMatch.index ?? 0) + keyMatch[0].length;
  let escaped = false;
  let end = -1;
  for (let index = start; index < raw.length; index += 1) {
    const char = raw[index] as string;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') {
      end = index;
      break;
    }
  }
  const value = raw.slice(start, end >= 0 ? end : raw.length);
  const decoded = decodeJsonStringPartial(value);
  return {
    needsTools,
    opening: decoded.text,
    complete: end >= 0 || decoded.complete,
  };
}

const IMAGE_INSPECT =
  /\b(?:inspect|describe|identify|what(?:'s|\s+is)|read|look\s+at|view|analyse|analyze|recogni[sz]e|extract\s+text)\b/i;
const IMAGE_OBJECT =
  /\b(?:image|picture|photo|logo|screenshot|png|jpe?g|webp)\b/i;
const IMAGE_ACTION =
  /\b(?:edit|crop|resize|convert|create|generate|export|write|save|remove|replace|background|ocr|translate|redraw|recreate|upscale|compress)\b/i;

export function normalizeImageTask(task: PlannedTaskWire): PlannedTaskWire {
  const text = `${task.title} ${task.tools_hint.join(" ")}`;
  if (!IMAGE_INSPECT.test(text) || !IMAGE_OBJECT.test(text) || IMAGE_ACTION.test(task.title)) {
    return task;
  }
  return {
    ...task,
    tools_hint: ["view_image"],
    difficulty: task.difficulty ?? "easy",
  };
}

export class Router {
  constructor(private readonly deps: RouterDeps) {}

  private async rawPlan(
    prompt: string,
    options: {
      client: ModelClient;
      reasoning: "none" | "low" | "medium" | "high" | "max";
      onOpeningDelta?: PlanOpeningHook;
    },
  ): Promise<Plan | null> {
    let raw = "";
    let emittedOpening = "";
    let streamNeedsTools: boolean | null = null;
    const message = await collect(
      options.client.stream(
        [
          { role: "system", content: prompt },
          { role: "user", content: "Return the JSON plan now." },
        ],
        null,
        {
          temperature: 0,
          maxTokens: 1_200,
          reasoningEffort: options.reasoning,
          responseFormat: { type: "json_object" },
          signal: this.deps.signal,
        },
      ),
      {
        onText: async (delta) => {
          raw += delta;
          const scan = scanPlanOpening(raw);
          streamNeedsTools = scan.needsTools ?? streamNeedsTools;
          if (streamNeedsTools !== true || !options.onOpeningDelta) return;
          if (scan.opening.length <= emittedOpening.length) return;
          const next = scan.opening.slice(emittedOpening.length);
          emittedOpening = scan.opening;
          await options.onOpeningDelta(next);
        },
      },
    );
    this.deps.onUsage?.(message.usage);
    const text = message.content.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
    const result = planSchema.safeParse(parsed);
    if (!result.success) return null;
    const needsTools = result.data.needs_tools !== false;
    const tasks = this.normalizeTasks(result.data.tasks ?? [], needsTools);
    return makePlan(
      needsTools,
      tasks,
      result.data.opening?.replace(/\s+/g, " ").trim(),
    );
  }

  private normalizeTasks(
    raw: z.infer<typeof taskSchema>[],
    needsTools: boolean,
  ): PlannedTaskWire[] {
    const tasks: PlannedTaskWire[] = [];
    const seen = new Set<string>();
    raw.forEach((item, index) => {
      const title = compactTitle(item.title, `Task ${index + 1}`);
      const key = title.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      tasks.push({
        id: this.uniqueId(item.id ?? `t${index + 1}`, tasks),
        title,
        depends_on: (item.depends_on ?? []).filter((id) =>
          tasks.some((task) => task.id === id),
        ),
        tools_hint: (item.tools_hint ?? []).filter((hint) => hint.trim()).slice(0, 12),
        ...(item.difficulty ? { difficulty: item.difficulty } : {}),
        ...(item.quiet ? { quiet: true } : {}),
      });
    });
    const merged = this.linkVerificationDependencies(
      this.mergeCreateAndShare(tasks),
    );
    const capped = merged.slice(0, this.deps.config.maxTasks);
    if (capped.length === 0 && needsTools) {
      return [fallbackTask("Handle the request")];
    }
    return capped;
  }

  /**
   * Creating an item and adding its attendees/recipients must be one write.
   * Otherwise the worker creates the object bare and then tries to patch it,
   * which is where duplicate events come from.
   */
  private mergeCreateAndShare(tasks: PlannedTaskWire[]): PlannedTaskWire[] {
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const merges = new Map<string, string>();
    const next = tasks.map((task) => ({
      ...task,
      depends_on: [...task.depends_on],
      tools_hint: [...task.tools_hint],
    }));
    for (const share of next) {
      if (merges.has(share.id)) continue;
      const shareIntent =
        /\b(?:share|invite|add)\b/i.test(share.title) &&
        /\b(?:event|meeting|calendar|attendee|guest|invitee)\b/i.test(share.title);
      if (!shareIntent) continue;
      const create = share.depends_on
        .map((id) => byId.get(id))
        .find(
          (parent) =>
            parent && /\b(?:create|make|schedule|book)\b/i.test(parent.title),
        );
      if (!create) continue;
      const createTask = next.find((task) => task.id === create.id);
      if (!createTask) continue;
      if (
        !/\b(?:attendee|guest|invitee|invite)\b/i.test(createTask.title)
      ) {
        const mergedTitle = `${createTask.title.replace(/[.!?]+$/, "")} and ${share.title
          .charAt(0)
          .toLowerCase()}${share.title.slice(1)}`;
        createTask.title = compactTitle(mergedTitle, createTask.title).slice(0, 90);
      }
      createTask.tools_hint = [
        ...new Set([...createTask.tools_hint, ...share.tools_hint]),
      ].slice(0, 12);
      merges.set(share.id, create.id);
    }
    if (merges.size === 0) return tasks;
    return next
      .filter((task) => !merges.has(task.id))
      .map((task) => ({
        ...task,
        depends_on: [
          ...new Set(
            task.depends_on
              .map((id) => merges.get(id) ?? id)
              .filter((id) => id !== task.id),
          ),
        ],
      }));
  }

  /**
   * A notification about a change must wait for that change's verification
   * task. Otherwise the transition can repeat the earlier "created" summary
   * after the check has already run.
   */
  private linkVerificationDependencies(
    tasks: PlannedTaskWire[],
  ): PlannedTaskWire[] {
    const checkPattern = /\b(?:verify|check|validate)\b/i;
    const notificationPattern =
      /\b(?:send|email|notify|tell|message|ping|share|publish|post|invite)\b/i;
    const checks = tasks.filter(
      (task) => checkPattern.test(task.title) && !notificationPattern.test(task.title),
    );
    if (checks.length === 0) return tasks;
    return tasks.map((task) => {
      if (!notificationPattern.test(task.title) || checkPattern.test(task.title)) {
        return task;
      }
      const check = checks.find((candidate) => {
        if (candidate.id === task.id) return false;
        if (candidate.depends_on.includes(task.id)) return false;
        return (
          candidate.depends_on.some((id) => task.depends_on.includes(id)) ||
          (task.depends_on.length === 0 && candidate.depends_on.length === 0)
        );
      });
      if (!check || task.depends_on.includes(check.id)) return task;
      return { ...task, depends_on: [...task.depends_on, check.id] };
    });
  }

  private uniqueId(candidate: string, tasks: PlannedTaskWire[]): string {
    const clean = candidate.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "t1";
    let id = clean;
    let index = 2;
    while (tasks.some((task) => task.id === id)) {
      id = `${clean}_${index}`;
      index += 1;
    }
    return id;
  }

  async plan(
    input: {
      latest: string;
      context: PromptContext;
      turnSummaries: string[];
      recentRequests?: string[];
      routingHint?: string;
    },
    hooks: { onOpeningDelta?: PlanOpeningHook } = {},
  ): Promise<Plan> {
    const prompt = routerPrompt({
      context: "",
      latest: input.latest,
      turnSummaries: input.turnSummaries,
      ...(input.recentRequests ? { recentRequests: input.recentRequests } : {}),
      ...(input.routingHint ? { routingHint: input.routingHint } : {}),
      tools: this.deps.tools.catalog(),
    });
    const withContext = `${prompt}\n\n${this.contextText(input.context)}`;
    let fallbackReason = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const plan = await this.rawPlan(
          attempt === 0
            ? withContext
            : `${withContext}\n\nYour previous reply was not a valid plan. Return ONLY the JSON object with needs_tools, opening and tasks.`,
          {
            client:
              attempt === 0
                ? this.deps.fastClient ?? this.deps.client
                : this.deps.client,
            reasoning:
              attempt === 0 ? "none" : this.deps.config.routerReasoning,
            ...(attempt === 0 && hooks.onOpeningDelta
              ? { onOpeningDelta: hooks.onOpeningDelta }
              : {}),
          },
        );
        if (plan) {
          return this.ensureComputerTask(
            this.sanitizeToolHints(plan, input.latest, input.context),
            input.context,
            input.latest,
          );
        }
        fallbackReason = "invalid-plan-json";
      } catch (error) {
        fallbackReason =
          error instanceof Error ? error.message.slice(0, 200) : "router-error";
        if (attempt === 1) break;
      }
    }
    return {
      needs_tools: true,
      opening: "I'll work through this and check the result before I answer.",
      fallbackReason: fallbackReason || "router-fallback",
      tasks: [
        fallbackTask("Gather what you need", "t1"),
        fallbackTask("Complete the request and check the result", "t2"),
      ],
    };
  }

  async checkLoop(input: LoopCheckInput): Promise<LoopDecision> {
    const prompt = [
      "You are the RockBot progress guard. The worker may be doing a bulk operation across many separate items.",
      'Return ONE JSON object: {"continue":true|false,"reason":"one short sentence"}.',
      "Rules:",
      "- Continue when recent actions succeeded and the task may still have untouched items.",
      "- Continue when the next requested actions target different items from the recent successes.",
      "- Stop only when the same action/target is repeating without progress, recent attempts failed consecutively, or the task is clearly complete and another write would duplicate work.",
      "- Never stop a task merely because several actions have already succeeded.",
      `USER REQUEST:\n${input.latest.slice(0, 2_000)}`,
      `CURRENT TASK:\n${input.taskTitle}`,
      `PLAN:\n${input.planTitles.map((title) => `- ${title}`).join("\n")}`,
      `SUCCESSFUL APP WRITES THIS TASK: ${input.successfulWrites}`,
      `CONSECUTIVE TOOL FAILURES: ${input.consecutiveFailures}`,
      `RECENT ACTIONS:\n${
        input.recentActions.length > 0
          ? input.recentActions.map((action) => `- ${action}`).join("\n")
          : "- none"
      }`,
      `REQUESTED NEXT WRITES: ${input.requestedWrites}${
        input.requestedTools.length > 0
          ? ` (${input.requestedTools.join(", ")})`
          : ""
      }`,
      "Return the JSON decision now.",
    ].join("\n\n");
    try {
      const message = await collect(
        this.deps.client.stream(
          [
            { role: "system", content: prompt },
            { role: "user", content: "Should the worker continue?" },
          ],
          null,
          {
            temperature: 0,
            maxTokens: 220,
            responseFormat: { type: "json_object" },
            signal: this.deps.signal,
          },
        ),
      );
      this.deps.onUsage?.(message.usage);
      const text = message.content.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try {
          const parsed = JSON.parse(text.slice(start, end + 1)) as Record<
            string,
            unknown
          >;
          const value =
            parsed.continue ??
            parsed.keep_going ??
            parsed.should_continue;
          if (typeof value === "boolean") {
            return {
              continue: value,
              ...(typeof parsed.reason === "string" && parsed.reason.trim()
                ? { reason: parsed.reason.trim().slice(0, 300) }
                : {}),
            };
          }
        } catch {
          // Fall through to the regex.
        }
      }
      const match = /"continue"\s*:\s*(true|false)/i.exec(text);
      if (match) {
        return { continue: match[1]?.toLowerCase() === "true" };
      }
    } catch {
      // Fail open: a guard failure must never cut off a valid bulk task.
    }
    return { continue: true, reason: "Progress guard unavailable; continuing." };
  }

  private ensureComputerTask(
    plan: Plan,
    context: PromptContext,
    latest: string,
  ): Plan {
    if (!context.computer || !context.computerRequested) return plan;
    if (plan.tasks.some((task) => task.tools_hint.includes("computer"))) {
      return plan;
    }
    if (plan.tasks.length === 0) {
      return {
        ...plan,
        needs_tools: true,
        tasks: [
          {
            id: "t1",
            title: compactTitle(latest, "Use the computer"),
            depends_on: [],
            tools_hint: ["computer"],
            difficulty: "normal",
          },
        ],
      };
    }
    const [first, ...rest] = plan.tasks;
    if (!first) return plan;
    return {
      ...plan,
      needs_tools: true,
      tasks: [
        {
          ...first,
          tools_hint: ["computer", ...first.tools_hint.filter((hint) => hint !== "computer")].slice(0, 12),
        },
        ...rest,
      ],
    };
  }

  private sanitizeToolHints(
    plan: Plan,
    latest: string,
    context: PromptContext,
  ): Plan {
    const imageReady = this.deps.tools.has("view_image");
    const tasks = imageReady ? plan.tasks.map(normalizeImageTask) : plan.tasks;
    const scope = `${latest} ${plan.opening ?? ""} ${tasks
      .map((task) => task.title)
      .join(" ")}`;
    if (
      !/\b(?:mcp|model context protocol|connectors?|connection|integrations?|account|settings?|api key|server config(?:uration)?)\b/i.test(
        scope,
      )
    ) {
      return tasks === plan.tasks ? plan : { ...plan, tasks };
    }
    const text = scope.toLowerCase();
    const relevant = (hint: string): boolean => {
      if (!hint.includes("__")) return true;
      const namespace = (hint.split("__")[0] ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
      if (!namespace || text.includes(namespace)) return true;
      const connector = context.connectors.find((entry) => {
        const name = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "");
        return name === namespace || namespace.includes(name) || name.includes(namespace);
      });
      if (!connector) return true;
      const tokens = connector.name
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3);
      return (
        text.includes(connector.name.toLowerCase()) ||
        tokens.some((token) => text.includes(token))
      );
    };
    return {
      ...plan,
      tasks: tasks.map((task) => ({
        ...task,
        tools_hint: task.tools_hint.filter(relevant),
      })),
    };
  }

  private contextText(context: PromptContext): string {
    const lines: string[] = [];
    if (context.files.length > 0) {
      lines.push(
        `FILES: ${context.files
          .slice(0, 40)
          .map((file) => file.name)
          .join(", ")}`,
      );
    }
    if (context.attachmentContext?.trim()) {
      lines.push(context.attachmentContext.trim());
    }
    const connected = context.connectors.filter((connector) => connector.connected);
    if (connected.length > 0) {
      lines.push(`CONNECTED APPS: ${connected.map((connector) => connector.name).join(", ")}`);
    }
    if (context.skills.length > 0) {
      lines.push(`SKILLS: ${context.skills.map((skill) => skill.name).join(", ")}`);
    }
    if (context.researchMode) {
      lines.push("RESEARCH MODE: ON. Plan thorough research and source-backed work.");
    }
    if (context.computer) {
      lines.push(
        `COMPUTER: available.${
          context.computerRequested
            ? " The user explicitly asked to use the computer. Plan one task with tools_hint [\"computer\"]."
            : " Use one computer task only for website work that has no connected-app tool."
        }${
          context.computerSession?.active
            ? ` A computer is already live${
                context.computerSession.pageTitle
                  ? ` on ${context.computerSession.pageTitle}`
                  : ""
              }.`
            : ""
        }`,
      );
    }
    return lines.join("\n");
  }

  async replan(input: {
    latest: string;
    context: PromptContext;
    completed: TaskOutcome[];
    reason: string;
    turnSummaries: string[];
    recentRequests?: string[];
    routingHint?: string;
  }): Promise<Plan> {
    const completedText = input.completed
      .map(
        (task) =>
          `${task.title}: ${task.status}${task.summary ? ` — ${task.summary}` : ""}${
            task.error ? ` — ${task.error}` : ""
          }`,
      )
      .join("\n");
    const prompt = [
      routerPrompt({
        context: "",
        latest: input.latest,
        turnSummaries: input.turnSummaries,
        ...(input.recentRequests ? { recentRequests: input.recentRequests } : {}),
        ...(input.routingHint ? { routingHint: input.routingHint } : {}),
        tools: this.deps.tools.catalog(),
      }),
      `COMPLETED TASKS:\n${completedText || "(none)"}`,
      `REPLAN REASON: ${input.reason}`,
      "Replace only the pending work. Do not repeat completed tasks.",
    ].join("\n\n");
    const completedIds = new Set(input.completed.map((task) => task.taskId));
    try {
      const plan = await this.rawPlan(prompt, {
        client: this.deps.client,
        reasoning: this.deps.config.routerReasoning,
      });
      if (plan) {
        const sanitized = this.sanitizeToolHints(
          plan,
          input.latest,
          input.context,
        );
        return uniqueReplanIds(
          {
            ...sanitized,
            tasks: this.linkVerificationDependencies(sanitized.tasks),
            replanned: true,
          },
          completedIds,
        );
      }
    } catch {
      // Fall through.
    }
    return uniqueReplanIds(
      {
        needs_tools: true,
        replanned: true,
        tasks: [fallbackTask(`Finish the request another way`)],
      },
      completedIds,
    );
  }
}

function uniqueReplanIds(plan: Plan, taken: Set<string>): Plan {
  const used = new Set(taken);
  const renamed = new Map<string, string>();
  const tasks = plan.tasks.map((task) => {
    let id = task.id;
    if (used.has(id)) {
      let suffix = 2;
      id = `${task.id}_r${suffix}`;
      while (used.has(id)) {
        suffix += 1;
        id = `${task.id}_r${suffix}`;
      }
      renamed.set(task.id, id);
    }
    used.add(id);
    return { ...task, id };
  });
  return {
    ...plan,
    tasks: tasks.map((task) => ({
      ...task,
      depends_on: [
        ...new Set(
          task.depends_on
            .map((id) => renamed.get(id) ?? id)
            .filter((id) => used.has(id)),
        ),
      ],
    })),
  };
}

function makePlan(
  needsTools: boolean,
  tasks: PlannedTaskWire[],
  opening?: string,
): Plan {
  if (!needsTools) {
    return { needs_tools: false, tasks: [], ...(opening ? { opening } : {}) };
  }
  return { needs_tools: true, tasks, ...(opening ? { opening } : {}) };
}

function fallbackTask(title: string, id = "t1"): PlannedTaskWire {
  return {
    id,
    title: compactTitle(title, "Handle the request").slice(0, 90),
    depends_on: [],
    tools_hint: [],
    difficulty: "normal",
  };
}

function titleFromMessage(message: string): string {
  const clean = lastUserText(message).replace(/[.!?]+$/, "");
  if (!clean) return "Handle the request";
  if (clean.length <= 70) return clean;
  return `${clean.slice(0, 67).trimEnd()}…`;
}
