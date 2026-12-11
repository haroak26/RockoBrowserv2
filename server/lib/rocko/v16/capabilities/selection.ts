import type { Capability } from "./types";

export interface ToolCatalogEntry {
  name: string;
  title: string;
  description: string;
}

export interface ToolSelectionTask {
  index: number;
  title: string;
  goal: string;
}

export function toolSelectionCatalog(
  capabilities: Capability[],
  exclude: Set<string> = new Set(),
  max = 64,
): ToolCatalogEntry[] {
  const seen = new Set<string>();
  const catalog: ToolCatalogEntry[] = [];
  for (const capability of capabilities) {
    if (exclude.has(capability.modelName)) continue;
    if (seen.has(capability.modelName)) continue;
    seen.add(capability.modelName);
    catalog.push({
      name: capability.modelName,
      title: capability.display.title,
      description: capability.description.replace(/\s+/g, " ").trim().slice(0, 180),
    });
    if (catalog.length >= max) break;
  }
  return catalog;
}

export function toolSelectorPrompt(input: {
  message: string;
  tasks: ToolSelectionTask[];
  catalog: ToolCatalogEntry[];
  conversation?: string;
}): string {
  const tasks = input.tasks
    .map(
      (task) =>
        `${task.index}. ${task.title}\n   Goal: ${task.goal || "handle this task"}`,
    )
    .join("\n");
  const catalog = input.catalog
    .map(
      (tool) =>
        `- ${tool.name} — ${tool.title}${tool.description ? `: ${tool.description}` : ""}`,
    )
    .join("\n");
  return [
    "You choose which app actions each task needs.",
    "Choose the minimum set of tools that can complete the task. Prefer one or two actions.",
    "Only choose names from the catalog. Never invent names.",
    "Words that describe the subject or content of a task are not actions. Only choose an app tool when the task actually performs an operation in that app.",
    "If a task needs no app action, return an empty tools array for it.",
    "Do not choose actions for a different app merely because the request mentions that app as context.",
    "Use the conversation to resolve references such as they, them, the event, the email, the reply or that task, and choose the app that owns that context.",
    "A follow-up about whether someone replied, responded or is attending usually needs a read action in the app that owns the invitation or email. A follow-up about an earlier event, task, issue or file usually needs a read action in that app.",
    "When the conversation says where something was sent or posted, use that same app for the follow-up. Do not switch to email unless the conversation mentions email.",
    "If the exact operation is missing from the catalog, choose the closest action from the same app instead of returning no tool.",
    "Only choose an app action when the user explicitly asks to perform it or the task clearly requires that app's data. Do not create tasks, events or messages as a side effect of general advice.",
    "When a task changes, shares or invites someone to an existing item, choose the update or edit action for that item, not a create action. Never recreate an item just to change it.",
    "",
    input.conversation
      ? `RECENT CONVERSATION:\n${input.conversation.slice(-4_000)}`
      : "",
    `USER REQUEST:\n${input.message.slice(0, 3_000)}`,
    "",
    `TASKS:\n${tasks}`,
    "",
    `CATALOG:\n${catalog}`,
    "",
    'Return JSON only, exactly in this shape: {"tasks":[{"index":1,"tools":["tool_name"]}]}. Include every task index.',
  ].join("\n");
}

function jsonCandidate(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const raw = fenced ? fenced[1] : text;
  const start = raw.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Parses a selector reply into a task-index → tool-name map.
 *
 * Unknown tool names and unknown task indexes are dropped. A task that the
 * model explicitly returned with an empty list is kept as an empty selection.
 * Returns null when the reply is unusable so the caller can fall back.
 */
export function parseToolSelection(
  text: string,
  tasks: ToolSelectionTask[],
  catalog: ToolCatalogEntry[],
): Map<number, string[]> | null {
  const parsed = jsonCandidate(text);
  if (!parsed) return null;
  const record = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
  const entries = Array.isArray(record?.tasks)
    ? record.tasks
    : Array.isArray(parsed)
      ? parsed
      : null;
  if (!entries) return null;

  const allowed = new Set(catalog.map((tool) => tool.name));
  const validIndexes = new Set(tasks.map((task) => task.index));
  const selection = new Map<number, string[]>();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const index = Number(item.index);
    if (!Number.isInteger(index) || !validIndexes.has(index)) continue;
    const names = Array.isArray(item.tools)
      ? item.tools
          .filter((name): name is string => typeof name === "string")
          .map((name) => name.trim().replace(/^`+|`+$/g, ""))
          .filter((name) => allowed.has(name))
      : [];
    selection.set(index, [...new Set(names)]);
  }
  return selection.size > 0 ? selection : null;
}

export function capabilitiesForSelection(
  capabilities: Capability[],
  names: string[] | undefined,
): Capability[] | null {
  if (!names) return null;
  const byName = new Map(
    capabilities.map((capability) => [capability.modelName, capability]),
  );
  const selected: Capability[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) continue;
    const capability = byName.get(name);
    if (!capability) continue;
    seen.add(name);
    selected.push(capability);
  }
  return selected;
}
