export interface ComposioActionResult {
  slug: string;
  ok: boolean;
  error?: string;
  data?: Record<string, unknown>;
}

export interface ComposioExecution {
  ok: boolean;
  failure: boolean;
  summary?: string;
  content: string;
  actions: ComposioActionResult[];
}

const WRITE_ACTION =
  /\b(?:CREATE|ADD|INSERT|SEND|UPDATE|DELETE|REMOVE|UPLOAD|POST|SHARE|INVITE|SCHEDULE|MOVE|COPY|ARCHIVE|CANCEL|BOOK|RSVP|REPLY|FORWARD)\b/i;

function extractJson(text: string): Record<string, unknown> | null {
  const starts = [text.indexOf("{"), text.indexOf("[")].filter((index) => index >= 0);
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (Array.isArray(parsed)) return { results: parsed };
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return record(parsed);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function string(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function resultEntries(data: Record<string, unknown> | null): unknown[] {
  if (!data) return [];
  if (Array.isArray(data.results)) return data.results;
  if (Array.isArray(data.data)) return data.data;
  return [];
}

function hasVerifiedPayload(slug: string, data: Record<string, unknown> | null): boolean {
  if (!data) return false;
  const response = record(data.response) ?? record(data.data) ?? data;
  if (!response) return false;
  const keys = Object.keys(response);
  if (keys.length === 0) return false;
  if (!WRITE_ACTION.test(slug)) return true;
  const id =
    string(response.id) ||
    string(response.eventId) ||
    string(response.event_id) ||
    string(response.htmlLink) ||
    string(response.html_link) ||
    string(response.url) ||
    string(response.webViewLink) ||
    string(response.messageId);
  return Boolean(id) || keys.some((key) => /^(?:id|.*_id|.*Id|htmlLink|webViewLink|url)$/.test(key));
}

function parseActions(payload: Record<string, unknown>): ComposioActionResult[] {
  const data = record(payload.data) ?? payload;
  const entries = resultEntries(data);
  const actions: ComposioActionResult[] = [];
  for (const entry of entries) {
    const item = record(entry);
    if (!item) continue;
    const slug =
      string(item.tool_slug) ||
      string(item.toolSlug) ||
      string(item.slug) ||
      string(item.tool) ||
      "app action";
    const error = string(item.error) || string(item.error_message);
    const response = record(item.response) ?? record(item.data) ?? record(item.result);
    const ok = !error && hasVerifiedPayload(slug, response ?? item);
    actions.push({
      slug,
      ok,
      ...(error ? { error } : {}),
      ...(response ? { data: response } : {}),
    });
  }
  if (actions.length === 0) {
    const slug =
      string(payload.tool_slug) ||
      string(payload.toolSlug) ||
      string(payload.slug) ||
      string(payload.tool) ||
      "app action";
    const error = string(payload.error) || string(payload.error_message);
    const response = record(payload.response) ?? record(payload.result) ?? data;
    actions.push({
      slug,
      ok: !error && hasVerifiedPayload(slug, response),
      ...(error ? { error } : {}),
      ...(response ? { data: response } : {}),
    });
  }
  return actions;
}

function actionName(slug: string): string {
  return slug.replace(/_/g, " ").toLowerCase();
}

export function parseComposioExecution(text: string): ComposioExecution | null {
  const payload = extractJson(text);
  if (!payload) return null;
  const hasEnvelope =
    "successful" in payload ||
    "error_count" in payload ||
    "success_count" in payload ||
    "results" in payload;
  const data = record(payload.data);
  const hasDataEnvelope =
    data !== null &&
    ("error_count" in data || "success_count" in data || Array.isArray(data.results));
  if (!hasEnvelope && !hasDataEnvelope) return null;

  const actions = parseActions(payload);
  const total =
    number(payload.total_count) ??
    number(data?.total_count) ??
    number(data?.totalCount) ??
    actions.length;
  const success =
    number(payload.success_count) ??
    number(data?.success_count) ??
    number(data?.successCount) ??
    actions.filter((action) => action.ok).length;
  const errors =
    number(payload.error_count) ??
    number(data?.error_count) ??
    number(data?.errorCount) ??
    actions.filter((action) => !action.ok).length;
  const successfulFlag = payload.successful !== false && data?.successful !== false;
  const ok = successfulFlag && errors === 0 && success >= Math.max(total, 1) && actions.every((action) => action.ok);

  const failed = actions.filter((action) => !action.ok);
  const summary = ok
    ? "Completed the request"
    : "Could not complete the request";

  const details = actions
    .map((action) => {
      const status = action.ok ? "OK" : `FAILED: ${action.error || "no verified result"}`;
      return `- ${action.slug}: ${status}`;
    })
    .join("\n");

  return {
    ok,
    failure: !ok,
    summary,
    content: `${ok ? "VERIFIED" : "FAILED"} app action result:\n${details}`,
    actions,
  };
}
