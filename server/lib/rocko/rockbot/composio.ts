import type { RockoMcpTool } from "../../mcp/client";
import type {
  ConnectorSource,
  ConnectorToolDescriptor,
} from "../../../../rockbot/connectors/registry";
import {
  appAndAction,
  collectSchemaBundle,
  collectSlugs,
  detectNoopWrite,
  extractComposioResponse,
  parseJson,
  schemaHasFields,
  type AppSchema,
} from "../v16/capabilities/sources/composio";

type McpSandbox = {
  tools: RockoMcpTool[];
  call(
    wireName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ text: string; isError: boolean }>;
};

interface ComposioMeta {
  search: RockoMcpTool | null;
  schema: RockoMcpTool | null;
  execute: RockoMcpTool | null;
}

export function findComposioMeta(sandbox: McpSandbox): ComposioMeta {
  const find = (needle: string) =>
    sandbox.tools.find((tool) =>
      tool.name.toLowerCase().includes(needle),
    ) ?? null;
  return {
    search: find("search_tools"),
    schema: find("get_tool_schema"),
    execute:
      find("multi_execute_tool") ?? find("proxy_execute") ?? find("execute_tool"),
  };
}

function slugify(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase()
    .slice(0, 40);
}

function appParts(slug: string): { namespace: string; action: string } {
  const parts = slug.split("_").filter(Boolean);
  const prefix = parts[0] ?? "app";
  const action = parts.slice(1).join("_") || "action";
  return {
    namespace: slugify(prefix) || "app",
    action: slugify(action) || "action",
  };
}

function humanAction(action: string): string {
  const clean = action.replace(/\s+/g, " ").trim();
  if (!clean) return "Action";
  let words = clean.split(" ");
  if (["get", "list", "check"].includes(words[words.length - 1] ?? "")) {
    const verb = words[words.length - 1] === "list" ? "list" : "check";
    words = [verb, ...words.slice(0, -1)];
  }
  const [first, ...rest] = words;
  const verb =
    first === "patch"
      ? "update"
      : first === "get"
        ? "check"
        : first;
  return `${verb.charAt(0).toUpperCase()}${verb.slice(1)}${
    rest.length ? ` ${rest.join(" ")}` : ""
  }`;
}

function labelForSlug(slug: string): string {
  const { app, action } = appAndAction(slug);
  return `${humanAction(action)} in ${app}`;
}

function readOnlySlug(slug: string): boolean {
  return /(?:^|_)(?:GET|LIST|SEARCH|FIND|FETCH|READ|CHECK|RETRIEVE|LOOKUP)(?:_|$)/.test(
    slug.toUpperCase(),
  );
}

function destructiveSlug(slug: string): boolean {
  return /(?:DELETE|REMOVE|CANCEL|ARCHIVE|PURGE|DROP)/.test(slug.toUpperCase());
}

function searchQueries(useCase: string): string[] {
  const queries = [useCase];
  if (
    /(?:share|invite|attendee|guest|update|edit|delete|cancel|move|send|reply|email|notify)/i.test(
      useCase,
    )
  ) {
    queries.push(
      `update, edit, invite, add an attendee, share or delete an existing item: ${useCase.slice(
        0,
        500,
      )}`,
    );
  }
  if (/(?:email|notify|message|let .* know|send)/i.test(useCase)) {
    queries.push(
      `send an email or notification message: ${useCase.slice(0, 500)}`,
    );
  }
  return [...new Set(queries)].slice(0, 3);
}

interface RemoteFileInfo {
  path?: string;
  filename?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function findRemoteFileInfo(
  value: unknown,
  depth = 0,
): RemoteFileInfo | null {
  if (depth > 5 || !value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findRemoteFileInfo(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const item = value as Record<string, unknown>;
  const info = asRecord(item.remote_file_info);
  if (info) {
    const path =
      typeof info.file_path === "string"
        ? info.file_path
        : typeof info.path === "string"
          ? info.path
          : undefined;
    const filename =
      typeof info.filename === "string" ? info.filename : undefined;
    if (path || filename) return { ...(path ? { path } : {}), ...(filename ? { filename } : {}) };
  }
  for (const entry of Object.values(item)) {
    const found = findRemoteFileInfo(entry, depth + 1);
    if (found) return found;
  }
  return null;
}

function remoteFileNotice(info: RemoteFileInfo): string {
  const target = info.path ?? info.filename ?? "the complete result";
  return `PROVIDER REMOTE FILE: ${target} is stored in the connected app's remote workbench, not in your sandbox workspace. The provider may call this its "sandbox"; it is not the workspace sandbox. Do not open it with bash. Re-query with narrower filters or a shorter time range so the result stays inline, or use the provider's remote workbench tool if one is available.`;
}

function findSessionId(value: unknown, depth = 0): string | null {
  if (depth > 6 || !value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findSessionId(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  const session = record.session;
  if (session && typeof session === "object") {
    const id = (session as Record<string, unknown>).id;
    if (typeof id === "string" && id.trim()) return id.trim();
  }
  if (typeof record.session_id === "string" && record.session_id.trim()) {
    return record.session_id.trim();
  }
  for (const entry of Object.values(record)) {
    const found = findSessionId(entry, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * Lazy Composio bridge. The model only ever sees concrete app tools; the
 * search/schema/multi-execute meta-tools stay inside this adapter.
 */
const discoveryCache = new Map<
  string,
  { expires: number; descriptors: ConnectorToolDescriptor[] }
>();
const DISCOVERY_TTL_MS = 10 * 60_000;

export class ComposioSource implements ConnectorSource {
  readonly id = "composio";
  readonly name = "Connected apps";
  readonly description =
    "Connected apps available through Composio. Search or use the concrete tools loaded for this turn.";
  readonly namespace = "app";
  readonly connected = true;
  private readonly descriptors = new Map<string, ConnectorToolDescriptor>();
  private sessionId: string | null = null;

  constructor(
    private readonly sandbox: McpSandbox,
    private readonly meta: ComposioMeta,
    private readonly owner: string,
    private readonly log: (line: string) => void,
  ) {}

  async listTools(): Promise<ConnectorToolDescriptor[]> {
    return [...this.descriptors.values()];
  }

  aliases(): string[] {
    return [...this.descriptors.values()]
      .map((descriptor) => descriptor.alias)
      .filter((alias): alias is string => Boolean(alias));
  }

  private upsertSchema(
    slug: string,
    description: string,
    schema: Record<string, unknown>,
  ): ConnectorToolDescriptor {
    const { namespace, action } = appParts(slug);
    const alias = `${namespace}__${action}`.slice(0, 64);
    const existing = this.descriptors.get(alias);
    const keepExistingSchema =
      Boolean(existing) && !schemaHasFields(schema);
    const descriptor: ConnectorToolDescriptor = {
      name: slug,
      alias,
      label: existing?.label ?? labelForSlug(slug),
      description:
        description.trim() ||
        existing?.description ||
        `${namespace.replace(/_/g, " ")} ${action.replace(/_/g, " ")}.`,
      parameters: keepExistingSchema ? existing!.parameters : schema,
      readOnly: existing?.readOnly ?? readOnlySlug(slug),
      destructive: existing?.destructive ?? destructiveSlug(slug),
    };
    this.descriptors.set(alias, descriptor);
    return descriptor;
  }

  private async hydrateSchemas(
    slugs: string[],
    signal?: AbortSignal,
  ): Promise<Map<string, AppSchema>> {
    const hydrated = new Map<string, AppSchema>();
    if (!this.meta.schema || slugs.length === 0) return hydrated;
    let missing = [...new Set(slugs.map((slug) => slug.toUpperCase()))].slice(0, 24);
    for (let attempt = 0; attempt < 2 && missing.length > 0; attempt += 1) {
      try {
        const result = await this.sandbox.call(
          this.meta.schema.wireName,
          {
            tool_slugs: missing,
            include: ["input_schema"],
            ...(this.sessionId ? { session_id: this.sessionId } : {}),
          },
          signal,
        );
        const parsed = parseJson(result.text);
        this.sessionId = findSessionId(parsed) ?? this.sessionId;
        const bundle = collectSchemaBundle(parsed, missing);
        for (const schema of bundle.schemas) {
          if (!schemaHasFields(schema.schema)) continue;
          hydrated.set(schema.slug, schema);
          this.upsertSchema(schema.slug, schema.description, schema.schema);
        }
        if (bundle.missing.length === 0) break;
        missing = bundle.missing;
      } catch (error) {
        this.log(
          `composio schema lookup failed · ${
            error instanceof Error ? error.message.slice(0, 160) : "request failed"
          }`,
        );
        break;
      }
      if (attempt === 0 && missing.length > 0 && !signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    return hydrated;
  }

  async fetchSchemas(names: string[], signal?: AbortSignal): Promise<void> {
    const missing = [
      ...new Set(
        names
          .map((name) => this.descriptors.get(name)?.name)
          .filter((slug): slug is string => typeof slug === "string")
          .filter((slug) => {
            const descriptor = [...this.descriptors.values()].find(
              (entry) => entry.name === slug,
            );
            return !descriptor || !schemaHasFields(descriptor.parameters);
          }),
      ),
    ];
    if (missing.length === 0) return;
    await this.hydrateSchemas(missing, signal);
  }

  async searchTools(
    query: string,
    signal?: AbortSignal,
  ): Promise<ConnectorToolDescriptor[]> {
    const search = this.meta.search;
    if (!search) return [];
    const useCase = query.replace(/\s+/g, " ").trim().slice(0, 900);
    if (!useCase) return [];
    const cacheKey = `${this.owner}:${useCase.toLowerCase()}`;
    const cached = discoveryCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      for (const descriptor of cached.descriptors) {
        if (descriptor.alias) this.descriptors.set(descriptor.alias, descriptor);
      }
      return cached.descriptors;
    }
    const found: ConnectorToolDescriptor[] = [];
    try {
      const searchResult = await this.sandbox.call(
        search.wireName,
        {
          queries: searchQueries(useCase).map((query) => ({ use_case: query })),
          session: { generate_id: true },
        },
        signal,
      );
      const parsed = parseJson(searchResult.text);
      this.sessionId = findSessionId(parsed) ?? this.sessionId;
      const slugs = collectSlugs(searchResult.text, parsed);
      if (slugs.length === 0) return [];
      const bundle = collectSchemaBundle(parsed, slugs);
      const hydrated =
        bundle.missing.length > 0
          ? await this.hydrateSchemas(bundle.missing, signal)
          : new Map<string, AppSchema>();
      const schemas = bundle.schemas.map(
        (schema) => hydrated.get(schema.slug) ?? schema,
      );
      for (const schema of schemas) {
        const descriptor = this.upsertSchema(
          schema.slug,
          schema.description,
          schema.schema,
        );
        if (!found.some((entry) => entry.alias === descriptor.alias)) {
          found.push(descriptor);
        }
      }
      if (found.length > 0) {
        discoveryCache.set(cacheKey, {
          expires: Date.now() + DISCOVERY_TTL_MS,
          descriptors: found,
        });
        if (discoveryCache.size > 120) {
          for (const [key, entry] of discoveryCache) {
            if (entry.expires <= Date.now()) discoveryCache.delete(key);
          }
        }
      }
    } catch (error) {
      this.log(
        `composio discovery failed · ${
          error instanceof Error ? error.message.slice(0, 160) : "request failed"
        }`,
      );
    }
    return found;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ text: string; isError: boolean }> {
    const execute = this.meta.execute;
    if (!execute) throw new Error("Connected apps are not available.");
    const result = await this.sandbox.call(
      execute.wireName,
      {
        tools: [{ tool_slug: name, arguments: args }],
        ...(this.sessionId ? { session_id: this.sessionId } : {}),
        sync_response_to_workbench: false,
      },
      signal,
    );
    const parsed = parseJson(result.text);
    this.sessionId = findSessionId(parsed) ?? this.sessionId;
    const outcome = extractComposioResponse(parsed, name);
    const ok = outcome.ok || outcome.success === true;
    const payload = outcome.response ?? parsed ?? result.text;
    const payloadRecord =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : null;
    const noop = ok ? detectNoopWrite(name, args, payloadRecord) : null;
    if (!ok || noop || (result.isError && outcome.success !== true)) {
      const readOnly = readOnlySlug(name);
      const raw = result.text.trim().slice(0, 4_000);
      const detail =
        noop
          ? `The app reported success but ${noop}.`
          : outcome.error ??
            (raw || "The connected app returned an error.");
      const authIssue = /not connected|unauthori[sz]ed|auth(?:entication)?|expired|reconnect/i.test(
        detail,
      );
      const guidance = authIssue
        ? "The connected app lost its connection. Do not retry this call; report the limitation and finish with what is already verified."
        : noop
          ? "Do not retry this write. Verify with a read action or report the limitation."
          : readOnly
            ? "Fix the arguments using the tool schema and retry once."
            : /argument|required|invalid|unknown|missing|must be|schema|status.?4/i.test(detail)
              ? "Fix the arguments using the tool schema and retry once. Never repeat the same write."
              : "This write may already have completed. Do not retry it blindly; verify the result with a read action first.";
      const text = [
        detail,
        raw && !detail.includes(raw) ? raw : "",
        guidance,
      ]
        .filter(Boolean)
        .join("\n\n");
      return { text: text.slice(0, 8_000), isError: true };
    }
    const serialized =
      typeof payload === "string" ? payload : JSON.stringify(payload);
    const remote =
      findRemoteFileInfo(parsed) ?? findRemoteFileInfo(payloadRecord);
    return {
      text: (remote ? `${remoteFileNotice(remote)}\n\n${serialized}` : serialized).slice(
        0,
        20_000,
      ),
      isError: false,
    };
  }
}

export function composioMetaTools(sandbox: McpSandbox): RockoMcpTool[] {
  const meta = findComposioMeta(sandbox);
  return [meta.search, meta.schema, meta.execute].filter(
    (tool): tool is RockoMcpTool => Boolean(tool),
  );
}
