import { composioToolkit, detectRequiredComposioToolkits } from "../../../../composio";
import type { RockoMcpTool } from "../../../../mcp/client";
import type { Capability, CapabilityResult } from "../types";
import { inferRisk, cleanModelName } from "../policy";
import { extractEvidence } from "../evidence";
import { humanizeIdentifier, sanitizeText, stepDisplay } from "../../display";
import { findComposioTools } from "./mcp";

type McpSandbox = Parameters<typeof findComposioTools>[0];

export interface AppSchema {
  slug: string;
  description: string;
  schema: Record<string, unknown>;
}

interface CacheEntry {
  expires: number;
  schemas: AppSchema[];
}

const schemaCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 10 * 60_000;

const APP_NAMES: Record<string, string> = {
  GOOGLECALENDAR: "Google Calendar",
  GOOGLEDRIVE: "Google Drive",
  GOOGLEDOCS: "Google Docs",
  GOOGLESHEETS: "Google Sheets",
  GOOGLESLIDES: "Google Slides",
  GOOGLETASKS: "Google Tasks",
  GOOGLE_MAPS: "Google Maps",
  GMAIL: "Gmail",
  MAGICSLIDES: "MagicSlides",
  NOTION: "Notion",
  SLACK: "Slack",
  GITHUB: "GitHub",
  FIGMA: "Figma",
  REDDIT: "Reddit",
  HACKERNEWS: "Hacker News",
};

export function appAndAction(slug: string): { app: string; action: string } {
  const parts = slug.split("_").filter(Boolean);
  const upper = slug.toUpperCase();
  const prefix = Object.keys(APP_NAMES)
    .sort((left, right) => right.length - left.length)
    .find((key) => upper === key || upper.startsWith(`${key}_`));
  if (prefix) {
    const rest = parts.slice(prefix.split("_").length).join(" ");
    const toolkit = composioToolkit(prefix.toLowerCase());
    return {
      app: toolkit?.name ?? APP_NAMES[prefix] ?? humanizeIdentifier(prefix),
      action: humanizeIdentifier(rest || "action").toLowerCase(),
    };
  }
  return {
    app: humanizeIdentifier(parts[0] ?? "Connected app"),
    action: humanizeIdentifier(parts.slice(1).join(" ") || "action").toLowerCase(),
  };
}

export function parseJson(text: string): unknown {
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function collectSlugs(text: string, parsed: unknown): string[] {
  const slugs = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 5) return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const item = record(value);
    if (!item) return;
    for (const key of [
      "tool_slug",
      "toolSlug",
      "tool_slugs",
      "primary_tool_slugs",
      "related_tool_slugs",
      "slugs",
    ]) {
      const entry = item[key];
      if (typeof entry === "string" && /^[A-Z0-9_]+$/.test(entry)) slugs.add(entry);
      if (Array.isArray(entry)) {
        for (const value of entry) {
          if (typeof value === "string" && /^[A-Z0-9_]+$/.test(value)) slugs.add(value);
        }
      }
    }
    for (const [key, entry] of Object.entries(item)) {
      const entryRecord = record(entry);
      if (
        entryRecord &&
        /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(key) &&
        ("input_schema" in entryRecord ||
          "input_parameters" in entryRecord ||
          "toolkit" in entryRecord ||
          "tool_slug" in entryRecord)
      ) {
        slugs.add(key);
      }
      visit(entry, depth + 1);
    }
  };
  visit(parsed, 0);
  if (slugs.size === 0) {
    for (const match of text.matchAll(/"tool_slug"\s*:\s*"([A-Z0-9_]+)"/g)) {
      if (match[1]) slugs.add(match[1]);
    }
  }
  return [...slugs].slice(0, 24);
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function emptySchema(): Record<string, unknown> {
  return { type: "object", properties: {} };
}

function schemaFields(schema: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  const properties = record(schema?.properties);
  return properties && Object.keys(properties).length > 0 ? properties : null;
}

export function schemaHasFields(schema: Record<string, unknown> | null | undefined): boolean {
  return Boolean(schemaFields(schema));
}

function readOnlySlug(slug: string): boolean {
  return /(?:^|_)(?:GET|LIST|SEARCH|FIND|FETCH|READ|CHECK|RETRIEVE|LOOKUP)(?:_|$)/.test(
    slug.toUpperCase(),
  );
}

function schemasFromItem(
  item: Record<string, unknown>,
): { description: string; schema: Record<string, unknown>; full: boolean } {
  const rawSchema =
    item.input_schema ??
    item.input_parameters ??
    item.input_params ??
    item.parameters ??
    item.args_schema ??
    item.parameters_schema ??
    item.schema ??
    item.inputSchema;
  const parsed = typeof rawSchema === "string" ? parseJson(rawSchema) : rawSchema;
  const schema = record(parsed) ?? emptySchema();
  const description =
    typeof item.description === "string"
      ? item.description
      : typeof item.description_short === "string"
        ? item.description_short
        : typeof item.name === "string"
          ? item.name
          : "";
  return {
    description: sanitizeText(description, 500),
    schema,
    full: Boolean(schemaFields(schema)),
  };
}

export interface SchemaBundle {
  schemas: AppSchema[];
  missing: string[];
}

/**
 * Parses both COMPOSIO_SEARCH_TOOLS and COMPOSIO_GET_TOOL_SCHEMAS envelopes.
 * Tools whose schema is only a `schemaRef` (hasFullSchema=false) are returned
 * with an empty schema and listed in `missing` so callers can hydrate them.
 */
export function collectSchemaBundle(
  parsed: unknown,
  slugs: string[],
): SchemaBundle {
  const wanted = new Set(slugs.map((slug) => slug.toUpperCase()));
  const found = new Map<
    string,
    { description: string; schema: Record<string, unknown>; full: boolean }
  >();

  const recordSchema = (slug: string, item: Record<string, unknown>): void => {
    const key = slug.toUpperCase();
    if (!/^[A-Z0-9_]+$/.test(key)) return;
    if (wanted.size > 0 && !wanted.has(key)) return;
    const next = schemasFromItem(item);
    const existing = found.get(key);
    if (!existing || next.full || !existing.full) {
      found.set(key, next);
    }
  };

  const visit = (value: unknown, depth: number): void => {
    if (depth > 5) return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const item = record(value);
    if (!item) return;
    const slugRaw =
      item.tool_slug ?? item.toolSlug ?? item.slug ?? item.tool_name ?? item.name;
    if (typeof slugRaw === "string") {
      recordSchema(slugRaw, item);
    }
    for (const [key, entry] of Object.entries(item)) {
      const entryRecord = record(entry);
      if (entryRecord) {
        if (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(key)) {
          recordSchema(key, entryRecord);
        }
        visit(entryRecord, depth + 1);
      } else if (Array.isArray(entry)) {
        visit(entry, depth + 1);
      }
    }
  };
  visit(parsed, 0);

  const schemas = slugs.map((slug) => {
    const key = slug.toUpperCase();
    const hit = found.get(key);
    return {
      slug: key,
      description: hit?.description ?? "",
      schema: hit?.schema ?? emptySchema(),
    };
  });
  const missing = slugs
    .map((slug) => slug.toUpperCase())
    .filter((slug) => !found.get(slug)?.full);
  return { schemas, missing };
}

export function collectSchemas(parsed: unknown, slugs: string[]): AppSchema[] {
  return collectSchemaBundle(parsed, slugs).schemas;
}

function flattenWriteArgs(args: Record<string, unknown>): Record<string, unknown> {
  const flat = { ...args };
  for (const key of ["body", "event", "data", "fields", "patch", "changes"]) {
    const nested = record(args[key]);
    if (nested) Object.assign(flat, nested);
  }
  return flat;
}

function emailsFrom(value: unknown): string[] {
  const emails = new Set<string>();
  const visit = (entry: unknown): void => {
    if (typeof entry === "string") {
      const match = entry.match(/[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/g);
      for (const email of match ?? []) emails.add(email.toLowerCase());
      return;
    }
    if (Array.isArray(entry)) {
      for (const item of entry) visit(item);
      return;
    }
    const item = record(entry);
    if (!item) return;
    for (const key of ["email", "address", "value"]) {
      if (typeof item[key] === "string") visit(item[key]);
    }
  };
  visit(value);
  return [...emails];
}

function readComparableString(value: unknown): string | null {
  const direct = stringValue(value);
  if (direct) return direct;
  const item = record(value);
  if (!item) return null;
  for (const key of ["dateTime", "datetime", "date", "value", "name", "title"]) {
    const found = stringValue(item[key]);
    if (found) return found;
  }
  return null;
}

/**
 * Detects the dangerous "success no-op" case: the provider accepted an update
 * but the returned object still shows the old values. Used by both pipelines.
 */
export function detectNoopWrite(
  slug: string,
  args: Record<string, unknown>,
  payload: Record<string, unknown> | null,
): string | null {
  if (readOnlySlug(slug)) return null;
  const envelope = record(payload);
  if (!envelope) return null;
  const envelopeData = record(envelope.data);
  const event =
    record(envelopeData?.response_data) ??
    record(envelope.response_data) ??
    envelopeData ??
    envelope;
  const flat = flattenWriteArgs(args);

  const requestedSummary = readComparableString(
    flat.summary ?? flat.title ?? flat.name,
  );
  const actualSummary = readComparableString(
    event.summary ?? event.title ?? event.name,
  );
  if (
    requestedSummary &&
    actualSummary &&
    requestedSummary.trim().toLowerCase() !== actualSummary.trim().toLowerCase()
  ) {
    return `the title is still "${actualSummary}"`;
  }

  if (Array.isArray(event.attendees)) {
    const requested = emailsFrom(
      flat.attendees ??
        flat.guests ??
        flat.invitees ??
        flat.recipients ??
        flat.attendee_emails,
    );
    if (requested.length > 0) {
      const actual = new Set(emailsFrom(event.attendees));
      const missing = requested.filter((email) => !actual.has(email));
      if (missing.length > 0) {
        return `the attendee list is unchanged (${missing.join(", ")} is missing)`;
      }
    }
  }

  for (const key of ["description", "location"]) {
    const requested = readComparableString(flat[key]);
    const actual = readComparableString(event[key]);
    if (requested && actual && requested.trim() !== actual.trim()) {
      return `the ${key} is unchanged`;
    }
  }
  return null;
}

export function extractComposioResponse(
  parsed: unknown,
  slug: string,
): {
  ok: boolean;
  success?: boolean;
  error?: string;
  response: Record<string, unknown> | null;
  logId?: string;
  statusCode?: number;
} {
  const candidate = record(parsed);
  const candidateData = record(candidate?.data);
  const results = Array.isArray(candidate?.results)
    ? candidate.results
    : Array.isArray(candidateData?.results)
      ? candidateData.results
      : Array.isArray(candidate?.data)
        ? candidate.data
        : [];
  const wanted = slug.toUpperCase();
  let matched: Record<string, unknown> | null = null;
  for (const entry of results) {
    const item = record(entry);
    if (!item) continue;
    const itemSlug = item.tool_slug ?? item.toolSlug ?? item.slug;
    if (typeof itemSlug === "string" && itemSlug.toUpperCase() !== wanted) continue;
    matched = item;
    break;
  }
  if (!matched && results.length === 1) matched = record(results[0]) ?? null;
  const item = matched ?? candidate;
  if (!item) return { ok: false, response: null };

  const envelope =
    record(item.response) ??
    record(item.result) ??
    (matched ? null : record(item.data));
  const responseData =
    record(envelope?.data) ?? record(item.data) ?? envelope ?? null;
  const messageCandidate =
    responseData && responseData !== envelope
      ? stringValue(responseData.message)
      : null;

  const explicitFailure =
    item.successful === false ||
    item.success === false ||
    item.ok === false ||
    envelope?.successful === false ||
    envelope?.success === false ||
    candidate?.successful === false;
  const errorCount =
    typeof candidateData?.error_count === "number"
      ? candidateData.error_count
      : typeof candidate?.error_count === "number"
        ? candidate.error_count
        : undefined;
  const successCount =
    typeof candidateData?.success_count === "number"
      ? candidateData.success_count
      : typeof candidate?.success_count === "number"
        ? candidate.success_count
        : undefined;
  const topError = stringValue(candidate?.error);
  const providerError =
    stringValue(item.error) ??
    stringValue(item.error_message) ??
    stringValue(envelope?.error) ??
    stringValue(envelope?.error_message) ??
    stringValue(responseData?.error) ??
    ((explicitFailure || (errorCount ?? 0) > 0) ? messageCandidate : null) ??
    topError ??
    undefined;
  const failedCount =
    errorCount ??
    results.reduce((total, entry) => {
      const result = record(entry);
      if (!result) return total;
      const response = record(result.response);
      return response?.successful === false || result.error
        ? total + 1
        : total;
    }, 0);
  const error =
    providerError ??
    (explicitFailure || failedCount > 0
      ? `${Math.max(failedCount, 1)} of ${Math.max(results.length, 1)} action${
          Math.max(results.length, 1) === 1 ? "" : "s"
        } failed.`
      : undefined);

  const success =
    item.successful === true ||
    item.success === true ||
    item.ok === true ||
    envelope?.successful === true ||
    envelope?.success === true ||
    (errorCount === 0 && (successCount ?? 0) > 0);
  const response =
    envelope ??
    record(item.result) ??
    record(item.data) ??
    (matched ? null : candidate);
  const logId =
    stringValue(candidate?.log_id) ??
    stringValue(candidateData?.log_id) ??
    stringValue(item.log_id) ??
    undefined;
  const statusCode =
    typeof responseData?.status_code === "number"
      ? responseData.status_code
      : typeof candidate?.status_code === "number"
        ? candidate.status_code
        : undefined;
  return {
    ok: !error && !explicitFailure,
    ...(success ? { success } : {}),
    ...(error ? { error } : {}),
    response,
    ...(logId ? { logId } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
  };
}

function composioCapability(input: {
  sandbox: McpSandbox;
  executeTool: RockoMcpTool;
  schema: AppSchema;
}): Capability {
  const { app, action } = appAndAction(input.schema.slug);
  const risk = inferRisk({
    name: input.schema.slug,
    description: input.schema.description,
  });
  const read = risk === "read";
  return {
    id: `composio:${input.schema.slug}`,
    source: "composio",
    modelName: cleanModelName(`${app}_${action}`, "app_action"),
    kind: read ? "read" : "action",
    risk,
    display: stepDisplay({
      title: read ? `Checking ${app}` : `Working in ${app}`,
      titleDone: read ? `Checked ${app}` : `Updated ${app}`,
    }),
    description:
      input.schema.description ||
      `${read ? "Read from" : "Make a change in"} ${app}: ${action}.`,
    parameters: input.schema.schema,
    async execute(args, ctx): Promise<CapabilityResult> {
      const result = await input.sandbox.call(
        input.executeTool.wireName,
        {
          tools: [{ tool_slug: input.schema.slug, arguments: args }],
          sync_response_to_workbench: false,
        },
        ctx.signal,
      );
      const parsed = parseJson(result.text);
      const outcome = extractComposioResponse(parsed, input.schema.slug);
      const payload =
        typeof outcome.response === "string"
          ? parseJson(outcome.response)
          : outcome.response ?? parsed;
      const payloadRecord = record(payload);
      const succeeded = outcome.ok || outcome.success === true;
      const noop = succeeded
        ? detectNoopWrite(input.schema.slug, args, payloadRecord)
        : null;
      if ((result.isError && outcome.success !== true) || !succeeded || noop) {
        const detail =
          noop ??
          outcome.error ??
          (result.isError ? "The connected app returned an error." : null) ??
          "The connected app returned an error.";
        return {
          ok: false,
          failure: true,
          ...(outcome.response || noop ? { ambiguous: true } : {}),
          summary: noop
            ? "The app reported success but nothing changed."
            : detail,
          content: noop
            ? `The action returned success but ${noop}. Do not retry this write. Verify with a read action or report the limitation.\n${result.text.slice(0, 6_000)}`
            : `The action failed:\n${detail}\n${result.text.slice(0, 6_000)}`,
          evidence: payloadRecord ? extractEvidence(payloadRecord) : [],
          raw: payloadRecord ?? result.text,
        };
      }
      const evidence = extractEvidence(payload ?? {});
      if (
        evidence.length === 0 &&
        (outcome.success === true ||
          /"(?:successful|success)"\s*:\s*true/i.test(result.text))
      ) {
        evidence.push({ kind: "success", label: "Result", value: "Verified success" });
      }
      return {
        ok: true,
        summary: `${app} · ${action}`,
        content: `RESULT:\n${JSON.stringify(payload ?? {}).slice(0, 12_000)}`,
        evidence,
        raw: payload ?? result.text,
      };
    },
  };
}

export async function createComposioCapabilities(input: {
  sandbox: McpSandbox;
  owner: string;
  useCase: string;
  requiredToolkits?: string[];
  signal: AbortSignal;
  log: (line: string) => void;
}): Promise<Capability[]> {
  const tools = findComposioTools(input.sandbox);
  if (!tools.search || !tools.execute) return [];
  const required = [
    ...new Set([
      ...(input.requiredToolkits ?? []),
      ...detectRequiredComposioToolkits(input.useCase).map(
        (id) => composioToolkit(id)?.name ?? id,
      ),
    ]),
  ]
    .map((name) => name.trim())
    .filter(Boolean);
  const requiredHint =
    required.length > 0
      ? required.join(", ")
      : detectRequiredComposioToolkits(input.useCase)
          .map((id) => composioToolkit(id)?.name ?? id)
          .join(", ");
  const key = `${input.owner}:${requiredHint.toLowerCase()}:${input.useCase
    .toLowerCase()
    .slice(0, 300)}`;
  const cached = schemaCache.get(key);
  if (cached && cached.expires > Date.now()) {
    return cached.schemas.map((schema) =>
      composioCapability({
        sandbox: input.sandbox,
        executeTool: tools.execute as RockoMcpTool,
        schema,
      }),
    );
  }

  const needsMutation =
    /\b(?:add|update|edit|invite|share|guest|attendee|delete|cancel|move|send|reply|forward|create|make)\b/i.test(
      input.useCase,
    );
  const queries =
    required.length > 0
      ? required.flatMap((name) => [
          `${name}: ${input.useCase.slice(0, 600)}`,
          ...(needsMutation
            ? [`${name}: update, edit, invite, add a guest, share or delete an existing item`]
            : []),
        ])
      : [input.useCase.slice(0, 800)];

  const searchOnce = async (
    query: string,
  ): Promise<{ text: string; parsed: unknown }> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const search = await input.sandbox.call(
          tools.search!.wireName,
          {
            queries: [{ use_case: query }],
            session: { generate_id: true },
          },
          input.signal,
        );
        return { text: search.text, parsed: parseJson(search.text) };
      } catch (error) {
        lastError = error;
        if (attempt === 0 && !input.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error("request failed");
  };

  try {
    const found = new Set<string>();
    let firstParsed: unknown = null;
    const runQueries = async (list: string[]) => {
      for (const query of list) {
        try {
          const search = await searchOnce(query);
          firstParsed ??= search.parsed;
          for (const slug of collectSlugs(search.text, search.parsed)) {
            found.add(slug);
          }
          if (found.size >= 32) break;
        } catch (error) {
          input.log(
            `composio search failed · ${
              error instanceof Error ? error.message.slice(0, 160) : "request failed"
            }`,
          );
        }
      }
    };
    await runQueries(queries);
    if (found.size === 0 && required.length > 0) {
      await runQueries([input.useCase.slice(0, 800)]);
    }
    const slugs = [...found].slice(0, 32);
    if (slugs.length === 0) return [];
    let bundle = collectSchemaBundle(firstParsed, slugs);
    if (tools.schema && bundle.missing.length > 0) {
      let missing = bundle.missing.slice(0, 32);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (missing.length === 0) break;
        try {
          const schemaResult = await input.sandbox.call(
            tools.schema.wireName,
            {
              tool_slugs: missing,
              include: ["input_schema"],
            },
            input.signal,
          );
          const hydrated = collectSchemaBundle(
            parseJson(schemaResult.text),
            missing,
          );
          const hydratedBySlug = new Map(
            hydrated.schemas.map((schema) => [schema.slug, schema]),
          );
          bundle = {
            schemas: bundle.schemas.map(
              (schema) => hydratedBySlug.get(schema.slug) ?? schema,
            ),
            missing: hydrated.missing,
          };
          missing = hydrated.missing;
        } catch (error) {
          input.log(
            `composio schema lookup failed · ${
              error instanceof Error ? error.message.slice(0, 160) : "request failed"
            }`,
          );
          break;
        }
        if (attempt === 0 && missing.length > 0 && !input.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    }
    if (bundle.missing.length > 0) {
      input.log(
        `composio schema incomplete · ${bundle.missing.slice(0, 6).join(",")}`,
      );
    }
    const { schemas } = bundle;
    if (schemas.length === 0) return [];
    schemaCache.set(key, { expires: Date.now() + CACHE_TTL_MS, schemas });
    return schemas.map((schema) =>
      composioCapability({
        sandbox: input.sandbox,
        executeTool: tools.execute as RockoMcpTool,
        schema,
      }),
    );
  } catch (error) {
    input.log(
      `composio discovery failed · ${
        error instanceof Error ? error.message.slice(0, 160) : "request failed"
      }`,
    );
    return [];
  }
}
