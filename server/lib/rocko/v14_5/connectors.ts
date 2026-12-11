import type { ToolRegistry, ToolRunContext, ToolSpec } from "../v11/engine/types";

export interface ComposioSearch {
  text: string;
  primary: string[];
  related: string[];
  slugs: string[];
  sessionId: string | null;
  active: Record<string, boolean>;
  accounts: Record<string, string[]>;
}

function lower(value: string): string {
  return value.toLowerCase();
}

export function findSpec(specs: ToolSpec[], needle: string): ToolSpec | null {
  const target = lower(needle);
  return (
    specs.find((spec) => lower(spec.name).includes(target)) ??
    specs.find((spec) => lower(spec.description).includes(target)) ??
    null
  );
}

export function isComposioRouter(specs: ToolSpec[]): boolean {
  return specs.some((spec) => /composio_(?:search_tools|multi_execute_tool|manage_connections)/i.test(spec.name));
}

async function run(
  tools: ToolRegistry,
  ctx: ToolRunContext,
  specs: ToolSpec[],
  needle: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string; data: Record<string, unknown> | null } | null> {
  const spec = findSpec(specs, needle);
  if (!spec) return null;
  const outcome = await tools.execute(spec.name, args, ctx);
  return {
    ok: outcome.ok,
    text: outcome.content,
    data: extractJson(outcome.content),
  };
}

export function extractJson(text: string): Record<string, unknown> | null {
  const starts = [text.indexOf("{"), text.indexOf("[")].filter((index) => index >= 0);
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function slugList(text: string, key: string): string[] {
  const match = new RegExp(`"${key}"\\s*:\\s*\\[([^\\]]*)\\]`, "i").exec(text);
  if (!match) return [];
  return [...(match[1] ?? "").matchAll(/"([A-Z0-9_]+)"/g)].map((entry) => entry[1] ?? "");
}

function statuses(text: string): Record<string, boolean> {
  const active: Record<string, boolean> = {};
  const pattern = /"toolkit"\s*:\s*"([^"]+)"[\s\S]{0,2000}?"has_active_connection"\s*:\s*(true|false)/gi;
  for (const match of text.matchAll(pattern)) {
    const toolkit = (match[1] ?? "").toLowerCase();
    if (toolkit) active[toolkit] = match[2] === "true";
  }
  return active;
}

function accounts(text: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const pattern = /"toolkit"\s*:\s*"([^"]+)"[\s\S]{0,4000}?"accounts"\s*:\s*\[([\s\S]*?)\]/gi;
  for (const match of text.matchAll(pattern)) {
    const toolkit = (match[1] ?? "").toLowerCase();
    const ids = [...(match[2] ?? "").matchAll(/"id"\s*:\s*"([^"]+)"/g)].map((entry) => entry[1] ?? "");
    if (toolkit) result[toolkit] = ids;
  }
  return result;
}

export async function searchComposio(
  tools: ToolRegistry,
  ctx: ToolRunContext,
  specs: ToolSpec[],
  useCase: string,
): Promise<ComposioSearch | null> {
  const result = await run(tools, ctx, specs, "composio_search_tools", {
    queries: [{ use_case: useCase }],
    session: { generate_id: true },
  });
  if (!result) return null;
  const text = result.text;
  const primary = slugList(text, "primary_tool_slugs");
  const related = slugList(text, "related_tool_slugs");
  const sessionMatch = /"session_id"\s*:\s*"([^"]+)"/i.exec(text);
  const slugs = [...new Set([...primary, ...related, ...[...text.matchAll(/"tool_slug"\s*:\s*"([A-Z0-9_]+)"/g)].map((entry) => entry[1] ?? "")])];
  return {
    text,
    primary,
    related,
    slugs,
    sessionId: sessionMatch?.[1] ?? null,
    active: statuses(text),
    accounts: accounts(text),
  };
}

function directSpec(specs: ToolSpec[], slug: string): ToolSpec | null {
  const target = lower(slug);
  return (
    specs.find((spec) => spec.category === "mcp" && lower(spec.name).endsWith(target)) ??
    specs.find((spec) => spec.category === "mcp" && lower(spec.name).includes(target)) ??
    null
  );
}

export async function executeComposio(
  tools: ToolRegistry,
  ctx: ToolRunContext,
  specs: ToolSpec[],
  slug: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string; data: Record<string, unknown> | null } | null> {
  const direct = directSpec(specs, slug);
  if (direct) {
    const outcome = await tools.execute(direct.name, args, ctx);
    return { ok: outcome.ok, text: outcome.content, data: extractJson(outcome.content) };
  }
  return run(tools, ctx, specs, "composio_multi_execute_tool", {
    tools: [{ tool_slug: slug, arguments: args }],
    sync_response_to_workbench: false,
  });
}

export async function manageComposioConnection(
  tools: ToolRegistry,
  ctx: ToolRunContext,
  specs: ToolSpec[],
  toolkit: string,
  action: "add" | "list" | "remove" = "add",
): Promise<{ ok: boolean; text: string; redirectUrl: string | null } | null> {
  const result = await run(tools, ctx, specs, "composio_manage_connections", {
    toolkits: [{ name: toolkit, action }],
  });
  if (!result) return null;
  const redirect = /"(?:redirect_url|url|setup_url)"\s*:\s*"(https:\/\/[^"]+)"/i.exec(result.text) ??
    /(https:\/\/[^\s"\\]+)/i.exec(result.text);
  return { ok: result.ok, text: result.text, redirectUrl: redirect?.[1] ?? null };
}

export function isActive(search: ComposioSearch, toolkit: string): boolean {
  return search.active[lower(toolkit)] === true;
}

export function directToolAvailable(specs: ToolSpec[], slug: string): boolean {
  return directSpec(specs, slug) !== null;
}

export function firstUrl(text: string, pattern: RegExp): string | null {
  return pattern.exec(text)?.[1] ?? null;
}
