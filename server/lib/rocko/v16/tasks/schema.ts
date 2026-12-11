import { z } from "zod";
import type { V16ToolSpec } from "../model";
import { taskTitle } from "../display";
import type { PlannedTask, PlannedTaskDraft, TaskAddArgs, TaskCompleteArgs } from "./types";

const planItemSchema = z.object({
  title: z.string().trim().min(1).max(80),
  goal: z.string().trim().min(1).max(400),
  done_when: z.string().trim().min(1).max(400),
});

const planSchema = z.object({
  tasks: z.array(planItemSchema).min(1).max(64),
});

const completeSchema = z.object({
  status: z.enum(["done", "failed"]),
  summary: z.string().trim().min(1).max(600),
  handoff: z.string().trim().max(600).optional(),
});

const addSchema = z.object({
  title: z.string().trim().min(1).max(80),
  goal: z.string().trim().min(1).max(400),
  done_when: z.string().trim().min(1).max(400),
});

export const TASK_PLAN_TOOL = "task_plan";
export const TASK_COMPLETE_TOOL = "task_complete";
export const TASK_ADD_TOOL = "task_add";

export const CONTROL_TOOL_NAMES = new Set([
  TASK_PLAN_TOOL,
  TASK_COMPLETE_TOOL,
  TASK_ADD_TOOL,
]);

export function isControlTool(name: string): boolean {
  return CONTROL_TOOL_NAMES.has(name);
}

export const taskPlanSpec: V16ToolSpec = {
  type: "function",
  function: {
    name: TASK_PLAN_TOOL,
    description:
      "Record the short ordered task list for this turn. Call this once, before doing any work. A task is an outcome the user can recognize, not a tool call.",
    strict: true,
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["tasks"],
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["title", "goal", "done_when"],
            properties: {
              title: {
                type: "string",
                maxLength: 80,
                description:
                  "User-facing outcome, for example 'Find the event on your calendar'. Never a raw tool name or slug.",
              },
              goal: {
                type: "string",
                maxLength: 400,
                description: "Internal, terse description of the work.",
              },
              done_when: {
                type: "string",
                maxLength: 400,
                description: "How Rocko knows the task is complete.",
              },
            },
          },
        },
      },
    },
  },
};

export const taskCompleteSpec: V16ToolSpec = {
  type: "function",
  function: {
    name: TASK_COMPLETE_TOOL,
    description:
      "Close the current task. Call this after you have seen the results of its work. `done` requires verified writes. `failed` is honest when the task could not be completed. `handoff` is one short sentence to the user before the next task.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["status", "summary"],
      properties: {
        status: { type: "string", enum: ["done", "failed"] },
        summary: {
          type: "string",
          maxLength: 600,
          description: "Internal one-line result for the task ledger.",
        },
        handoff: {
          type: "string",
          maxLength: 600,
          description:
            "Optional user-facing sentence spoken after this task, before the next one. One or two sentences. Do not repeat the final answer.",
        },
      },
    },
  },
};

export const taskAddSpec: V16ToolSpec = {
  type: "function",
  function: {
    name: TASK_ADD_TOOL,
    description:
      "Add one task that was not in the original plan because the work revealed it was needed. Use sparingly.",
    strict: true,
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title", "goal", "done_when"],
      properties: {
        title: { type: "string", maxLength: 80 },
        goal: { type: "string", maxLength: 400 },
        done_when: { type: "string", maxLength: 400 },
      },
    },
  },
};

export function normalizePlan(
  raw: unknown,
  maxTasks: number,
): PlannedTaskDraft[] | null {
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) return null;
  const seen = new Set<string>();
  const tasks: PlannedTaskDraft[] = [];
  for (const item of parsed.data.tasks) {
    const title = taskTitle(item.title);
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tasks.push({
      title,
      goal: item.goal.trim(),
      doneWhen: item.done_when.trim(),
    });
    if (tasks.length >= maxTasks) break;
  }
  return tasks.length > 0 ? tasks : null;
}

export function planTasksFromDrafts(
  drafts: PlannedTaskDraft[],
  fallbackTitle: string,
): PlannedTask[] {
  if (drafts.length === 0) {
    drafts = [
      {
        title: taskTitle(fallbackTitle, "Handle the request"),
        goal: fallbackTitle.slice(0, 400),
        doneWhen: "The request has been handled or the limitation is clear.",
      },
    ];
  }
  return drafts.map((draft, index) => ({
    id: `task-${index + 1}`,
    index: index + 1,
    title: taskTitle(draft.title, `Task ${index + 1}`),
    goal: draft.goal,
    doneWhen: draft.doneWhen,
  }));
}

export function nextPlannedTask(
  drafts: PlannedTaskDraft[],
  index: number,
): PlannedTask {
  const draft = drafts[0] ?? {
    title: `Task ${index}`,
    goal: "",
    doneWhen: "",
  };
  return {
    id: `task-${index}`,
    index,
    title: taskTitle(draft.title, `Task ${index}`),
    goal: draft.goal,
    doneWhen: draft.doneWhen,
  };
}

export function parseTaskComplete(
  raw: unknown,
): { ok: true; value: TaskCompleteArgs } | { ok: false; error: string } {
  const parsed = completeSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: `task_complete arguments are invalid${
        first ? `: ${first.path.join(".")} ${first.message}` : ""
      }.`,
    };
  }
  return {
    ok: true,
    value: {
      status: parsed.data.status,
      summary: parsed.data.summary,
      ...(parsed.data.handoff ? { handoff: parsed.data.handoff } : {}),
    },
  };
}

export function parseTaskAdd(
  raw: unknown,
): { ok: true; value: TaskAddArgs } | { ok: false; error: string } {
  const parsed = addSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "task_add arguments are invalid." };
  }
  return {
    ok: true,
    value: {
      title: taskTitle(parsed.data.title),
      goal: parsed.data.goal.trim(),
      doneWhen: parsed.data.done_when.trim(),
    },
  };
}

export function validatePlanArgs(raw: unknown): string | null {
  const parsed = planSchema.safeParse(raw);
  if (parsed.success) return null;
  const first = parsed.error.issues[0];
  return `task_plan arguments are invalid${
    first ? `: ${first.path.join(".")} ${first.message}` : ""
  }.`;
}
