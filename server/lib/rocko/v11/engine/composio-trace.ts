/**
 * Turns Composio's MCP meta-tool calls into specific, human trace labels.
 *
 * Composio hides app work behind COMPOSIO_SEARCH_TOOLS ->
 * COMPOSIO_GET_TOOL_SCHEMAS -> COMPOSIO_MULTI_EXECUTE_TOOL. The UI should not
 * expose that plumbing, and "checked the app action" tells the user nothing.
 * These helpers read the tool arguments and describe the real action, e.g.
 * "Searching unread emails in Gmail".
 */

export type ComposioTraceKind =
  | "search"
  | "schema"
  | "execute"
  | "connect"
  | "wait"
  | "skill"
  | "other";

export interface ComposioTrace {
  kind: ComposioTraceKind;
  label: string;
  doneLabel: string;
  app: string | null;
}

interface Toolkit {
  prefix: string;
  id: string;
  name: string;
}

interface Verb {
  running: string;
  done: string;
  /** Add "a"/"an" when the object is a singular countable noun. */
  article?: boolean;
  /** The action reads or looks something up; its target can be refined. */
  read?: boolean;
}

const TOOLKITS: Toolkit[] = [
  { prefix: "GOOGLEDRIVE", id: "googledrive", name: "Google Drive" },
  { prefix: "GOOGLE_DRIVE", id: "googledrive", name: "Google Drive" },
  { prefix: "MAGICSLIDES", id: "magicslides", name: "MagicSlides" },
  { prefix: "MAGIC_SLIDES", id: "magicslides", name: "MagicSlides" },
  { prefix: "GOOGLESLIDES", id: "googleslides", name: "Google Slides" },
  { prefix: "GOOGLE_SLIDES", id: "googleslides", name: "Google Slides" },
  { prefix: "GOOGLECALENDAR", id: "googlecalendar", name: "Google Calendar" },
  { prefix: "GOOGLE_CALENDAR", id: "googlecalendar", name: "Google Calendar" },
  { prefix: "GOOGLETASKS", id: "googletasks", name: "Google Tasks" },
  { prefix: "GOOGLE_TASKS", id: "googletasks", name: "Google Tasks" },
  { prefix: "GOOGLEMAPS", id: "google_maps", name: "Google Maps" },
  { prefix: "GOOGLE_MAPS", id: "google_maps", name: "Google Maps" },
  { prefix: "GOOGLESHEETS", id: "googlesheets", name: "Google Sheets" },
  { prefix: "GOOGLE_SHEETS", id: "googlesheets", name: "Google Sheets" },
  { prefix: "GOOGLEDOCS", id: "googledocs", name: "Google Docs" },
  { prefix: "GOOGLE_DOCS", id: "googledocs", name: "Google Docs" },
  { prefix: "HACKERNEWS", id: "hackernews", name: "Hacker News" },
  { prefix: "HACKER_NEWS", id: "hackernews", name: "Hacker News" },
  { prefix: "GMAIL", id: "gmail", name: "Gmail" },
  { prefix: "NOTION", id: "notion", name: "Notion" },
  { prefix: "SLACK", id: "slack", name: "Slack" },
  { prefix: "GITHUB", id: "github", name: "GitHub" },
  { prefix: "FIGMA", id: "figma", name: "Figma" },
  { prefix: "REDDIT", id: "reddit", name: "Reddit" },
  { prefix: "DISCORD", id: "discord", name: "Discord" },
  { prefix: "TELEGRAM", id: "telegram", name: "Telegram" },
  { prefix: "LINKEDIN", id: "linkedin", name: "LinkedIn" },
  { prefix: "YOUTUBE", id: "youtube", name: "YouTube" },
  { prefix: "LINEAR", id: "linear", name: "Linear" },
  { prefix: "JIRA", id: "jira", name: "Jira" },
  { prefix: "ASANA", id: "asana", name: "Asana" },
  { prefix: "TRELLO", id: "trello", name: "Trello" },
  { prefix: "DROPBOX", id: "dropbox", name: "Dropbox" },
  { prefix: "AIRTABLE", id: "airtable", name: "Airtable" },
  { prefix: "HUBSPOT", id: "hubspot", name: "HubSpot" },
  { prefix: "SALESFORCE", id: "salesforce", name: "Salesforce" },
  { prefix: "STRIPE", id: "stripe", name: "Stripe" },
  { prefix: "CALENDLY", id: "calendly", name: "Calendly" },
  { prefix: "OUTLOOK", id: "outlook", name: "Outlook" },
].sort((left, right) => right.prefix.length - left.prefix.length);

const NAME_BY_ID = new Map<string, string>(
  TOOLKITS.map((toolkit) => [toolkit.id, toolkit.name]),
);

const APP_NAMES = [...new Set(TOOLKITS.map((toolkit) => toolkit.name))];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const APP_PATTERNS = APP_NAMES.map((name) => ({
  name,
  pattern: new RegExp(`\\b${escapeRegex(name)}\\b`, "i"),
}));

const VERBS: Record<string, Verb> = {
  FETCH: { running: "Fetching", done: "Fetched", article: true, read: true },
  GET: { running: "Getting", done: "Got", article: true, read: true },
  RETRIEVE: { running: "Fetching", done: "Fetched", article: true, read: true },
  LIST: { running: "Listing", done: "Listed", article: true, read: true },
  SEARCH: { running: "Searching", done: "Searched", article: true, read: true },
  QUERY: { running: "Searching", done: "Searched", article: true, read: true },
  FIND: { running: "Finding", done: "Found", article: true, read: true },
  READ: { running: "Reading", done: "Read", article: true, read: true },
  VIEW: { running: "Viewing", done: "Viewed", article: true, read: true },
  SEND: { running: "Sending", done: "Sent", article: true },
  CREATE: { running: "Creating", done: "Created", article: true },
  GENERATE: { running: "Creating", done: "Created", article: true },
  ADD: { running: "Adding", done: "Added", article: true },
  INSERT: { running: "Adding", done: "Added", article: true },
  UPDATE: { running: "Updating", done: "Updated" },
  PATCH: { running: "Updating", done: "Updated" },
  EDIT: { running: "Editing", done: "Edited" },
  DELETE: { running: "Deleting", done: "Deleted" },
  REMOVE: { running: "Removing", done: "Removed" },
  MOVE: { running: "Moving", done: "Moved" },
  COPY: { running: "Copying", done: "Copied" },
  DOWNLOAD: { running: "Downloading", done: "Downloaded" },
  UPLOAD: { running: "Uploading", done: "Uploaded" },
  REPLY: { running: "Replying to", done: "Replied to", article: true },
  FORWARD: { running: "Forwarding", done: "Forwarded", article: true },
  ARCHIVE: { running: "Archiving", done: "Archived" },
  TRASH: { running: "Trashing", done: "Trashed" },
  MARK: { running: "Marking", done: "Marked" },
  COMPLETE: { running: "Completing", done: "Completed" },
  SCHEDULE: { running: "Scheduling", done: "Scheduled", article: true },
  INVITE: { running: "Inviting", done: "Invited", article: true },
  COMMENT: { running: "Commenting on", done: "Commented on", article: true },
  OPEN: { running: "Opening", done: "Opened", article: true },
  CLOSE: { running: "Closing", done: "Closed" },
  MERGE: { running: "Merging", done: "Merged" },
  STAR: { running: "Starring", done: "Starred" },
  UNSTAR: { running: "Unstarring", done: "Unstarred" },
  LABEL: { running: "Labeling", done: "Labeled" },
  CANCEL: { running: "Canceling", done: "Canceled" },
  ACCEPT: { running: "Accepting", done: "Accepted" },
  DECLINE: { running: "Declining", done: "Declined" },
  PAUSE: { running: "Pausing", done: "Paused" },
  RESUME: { running: "Resuming", done: "Resumed" },
  RUN: { running: "Running", done: "Ran" },
  EXECUTE: { running: "Running", done: "Ran" },
  WRITE: { running: "Writing", done: "Wrote" },
  ASSIGN: { running: "Assigning", done: "Assigned" },
  UNASSIGN: { running: "Unassigning", done: "Unassigned" },
};

const ARTICLES: Record<string, string> = {
  account: "an",
  attachment: "an",
  channel: "a",
  comment: "a",
  contact: "a",
  deck: "a",
  draft: "a",
  email: "an",
  event: "an",
  file: "a",
  folder: "a",
  invoice: "an",
  issue: "an",
  label: "a",
  meeting: "a",
  message: "a",
  page: "a",
  post: "a",
  presentation: "a",
  profile: "a",
  pull: "a",
  repo: "a",
  repository: "a",
  sheet: "a",
  slide: "a",
  task: "a",
  thread: "a",
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(
  source: Record<string, unknown>,
  names: string[],
): string {
  for (const name of names) {
    const value = text(source[name]);
    if (value) return value;
  }
  return "";
}

function collectText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(collectText).join(" ");
  const object = record(value);
  if (!object) return "";
  return Object.values(object).map(collectText).join(" ");
}

function appFromText(value: string): string | null {
  const matches = new Set<string>();
  for (const { name, pattern } of APP_PATTERNS) {
    if (pattern.test(value)) matches.add(name);
  }
  return matches.size === 1 ? [...matches][0] ?? null : null;
}

function appFromId(value: string): string | null {
  const clean = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const direct = NAME_BY_ID.get(clean) ?? NAME_BY_ID.get(clean.replace(/_/g, ""));
  if (direct) return direct;
  for (const [id, name] of NAME_BY_ID) {
    if (clean.startsWith(id)) return name;
  }
  return appFromText(clean);
}

interface ParsedSlug {
  app: string | null;
  verb: Verb;
  object: string;
}

function titleCase(value: string): string {
  if (!value) return "";
  return `${value.charAt(0)}${value.slice(1).toLowerCase()}`;
}

function parseSlug(slug: string): ParsedSlug {
  const normalized = slug.trim().toUpperCase();
  let app: string | null = null;
  let rest = normalized;
  for (const toolkit of TOOLKITS) {
    if (normalized.startsWith(toolkit.prefix)) {
      app = toolkit.name;
      rest = normalized.slice(toolkit.prefix.length).replace(/^_+/, "");
      break;
    }
  }
  if (!app) {
    const parts = normalized.split("_").filter(Boolean);
    if (parts.length > 1 && (parts[0] ?? "").length >= 3) {
      app = titleCase(parts[0] ?? "");
      rest = parts.slice(1).join("_");
    }
  }
  const words = rest.split("_").filter(Boolean);
  const verb = VERBS[words[0] ?? ""] ?? { running: "Using", done: "Used" };
  const objectWords = VERBS[words[0] ?? ""] ? words.slice(1) : words;
  return {
    app,
    verb,
    object: objectWords.join(" ").toLowerCase(),
  };
}

function withArticle(verb: Verb, object: string): string {
  if (!verb.article || !object) return object;
  if (/^(?:a|an|the)\s/.test(object)) return object;
  if (object.endsWith("s") || object.includes(" as ")) return object;
  const first = object.split(" ")[0] ?? "";
  const article = ARTICLES[first];
  return article ? `${article} ${object}` : object;
}

function compose(
  app: string | null,
  verb: Verb,
  object: string,
): { label: string; doneLabel: string } {
  const preposition = verb.running.match(/\b(?:to|on|in|for)$/)?.[0];
  const cleanObject =
    preposition && object.startsWith(`${preposition} `)
      ? object.slice(preposition.length + 1)
      : object;
  const noun = withArticle(verb, cleanObject);
  if (!app) {
    return {
      label: noun ? `${verb.running} ${noun}` : verb.running,
      doneLabel: noun ? `${verb.done} ${noun}` : verb.done,
    };
  }
  if (!noun) {
    return {
      label: `${verb.running} ${app}`,
      doneLabel: `${verb.done} ${app}`,
    };
  }
  return {
    label: `${verb.running} ${noun} in ${app}`,
    doneLabel: `${verb.done} ${noun} in ${app}`,
  };
}

function gmailTarget(
  app: string | null,
  verb: Verb,
  object: string,
  args: Record<string, unknown>,
): string {
  if (app !== "Gmail" || !verb.read) return object;
  const query = firstString(args, ["q", "query", "search_query", "searchQuery"]);
  if (!query) return object;
  const lowered = query.toLowerCase();
  const noun = object.includes("thread")
    ? "threads"
    : object.includes("draft")
      ? "drafts"
      : "emails";
  const modifiers: string[] = [];
  if (/\bis:unread\b/.test(lowered) || /\bunread\b/.test(lowered)) {
    modifiers.push("unread");
  }
  if (/\bis:starred\b/.test(lowered)) modifiers.push("starred");
  if (/\bis:important\b/.test(lowered)) modifiers.push("important");
  if (/\bin:inbox\b/.test(lowered) || /\blabel:inbox\b/.test(lowered)) {
    modifiers.push("inbox");
  }
  if (modifiers.length > 0) return `${modifiers.join(" ")} ${noun}`;
  const from = lowered.match(/\bfrom:("([^"]+)"|[^\s]+)/);
  if (from) {
    const value = (from[2] ?? from[1] ?? "").slice(0, 40);
    if (value) return `${noun} from ${value}`;
  }
  const subject = lowered.match(/\bsubject:("([^"]+)"|[^\s]+)/);
  if (subject) {
    const value = (subject[2] ?? subject[1] ?? "").slice(0, 40);
    if (value) return `${noun} about ${value}`;
  }
  return object;
}

interface ExecuteEntry {
  slug: string;
  args: Record<string, unknown>;
}

function executeEntries(args: Record<string, unknown>): ExecuteEntry[] {
  const raw = args.tools;
  const entries: ExecuteEntry[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const entry = record(item);
      if (!entry) continue;
      const slug = text(entry.tool_slug ?? entry.toolSlug ?? entry.slug);
      if (!slug) continue;
      entries.push({ slug, args: record(entry.arguments) ?? {} });
    }
  }
  if (entries.length === 0) {
    const slug = text(args.tool_slug ?? args.toolSlug ?? args.slug);
    if (slug) {
      entries.push({ slug, args: record(args.arguments) ?? {} });
    }
  }
  return entries;
}

function executeTrace(args: Record<string, unknown>): ComposioTrace {
  const entries = executeEntries(args);
  if (entries.length === 0) {
    return {
      kind: "execute",
      label: "Running a connected app action",
      doneLabel: "Ran a connected app action",
      app: null,
    };
  }
  if (entries.length === 1) {
    const entry = entries[0] as ExecuteEntry;
    const parsed = parseSlug(entry.slug);
    const target = gmailTarget(parsed.app, parsed.verb, parsed.object, entry.args);
    const verb =
      parsed.app === "Gmail" && parsed.verb.running === "Fetching" && target !== parsed.object
        ? { running: "Searching", done: "Searched", article: true, read: true }
        : parsed.verb;
    const composed = compose(parsed.app, verb, target);
    return { kind: "execute", ...composed, app: parsed.app };
  }
  const apps = new Set(
    entries
      .map((entry) => parseSlug(entry.slug).app)
      .filter((app): app is string => Boolean(app)),
  );
  if (apps.size === 1) {
    const app = [...apps][0] as string;
    return {
      kind: "execute",
      label: `Running ${entries.length} ${app} actions`,
      doneLabel: `Ran ${entries.length} ${app} actions`,
      app,
    };
  }
  return {
    kind: "execute",
    label: `Running ${entries.length} connected app actions`,
    doneLabel: `Ran ${entries.length} connected app actions`,
    app: null,
  };
}

function searchTrace(args: Record<string, unknown>): ComposioTrace {
  const app = appFromText(collectText(args));
  if (app) {
    return {
      kind: "search",
      label: `Searching for the right ${app} action`,
      doneLabel: `Found the right ${app} action`,
      app,
    };
  }
  return {
    kind: "search",
    label: "Searching your connected apps",
    doneLabel: "Searched your connected apps",
    app: null,
  };
}

function schemaTrace(args: Record<string, unknown>): ComposioTrace {
  const raw = args.tool_slugs ?? args.toolSlugs ?? args.slugs;
  const slugs = Array.isArray(raw)
    ? raw.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    : [];
  const apps = new Set(
    slugs
      .map((slug) => parseSlug(slug).app)
      .filter((app): app is string => Boolean(app)),
  );
  if (apps.size === 1) {
    const app = [...apps][0] as string;
    return {
      kind: "schema",
      label: `Checking the ${app} action`,
      doneLabel: `Checked the ${app} action`,
      app,
    };
  }
  if (apps.size > 1) {
    return {
      kind: "schema",
      label: `Checking ${apps.size} app actions`,
      doneLabel: `Checked ${apps.size} app actions`,
      app: null,
    };
  }
  return {
    kind: "schema",
    label: "Checking the app action",
    doneLabel: "Checked the app action",
    app: null,
  };
}

function connectTrace(args: Record<string, unknown>): ComposioTrace {
  const raw = args.toolkits;
  const names = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const entry = record(item);
      const id = text(entry?.name ?? entry?.toolkit ?? item);
      const app = id ? appFromId(id) : null;
      if (app) names.add(app);
    }
  }
  if (names.size === 1) {
    const app = [...names][0] as string;
    return {
      kind: "connect",
      label: `Connecting ${app}`,
      doneLabel: `Connected ${app}`,
      app,
    };
  }
  return {
    kind: "connect",
    label: "Updating app connections",
    doneLabel: "Updated app connections",
    app: null,
  };
}

function waitTrace(args: Record<string, unknown>): ComposioTrace {
  const app = appFromText(collectText(args));
  if (app) {
    return {
      kind: "wait",
      label: `Waiting for ${app} sign-in`,
      doneLabel: `${app} sign-in complete`,
      app,
    };
  }
  return {
    kind: "wait",
    label: "Waiting for app sign-in",
    doneLabel: "App sign-in complete",
    app: null,
  };
}

export function isComposioTool(toolName: string): boolean {
  return toolName.toUpperCase().startsWith("COMPOSIO_");
}

export function composioTrace(
  toolName: string,
  args: Record<string, unknown>,
): ComposioTrace | null {
  const name = toolName.toUpperCase();
  if (!name.startsWith("COMPOSIO_")) return null;
  if (name.includes("SEARCH_TOOLS")) return searchTrace(args);
  if (name.includes("GET_TOOL_SCHEMAS")) return schemaTrace(args);
  if (
    name.includes("MULTI_EXECUTE") ||
    name.includes("PROXY_EXECUTE") ||
    name.includes("REMOTE_BASH") ||
    name.includes("REMOTE_WORKBENCH")
  ) {
    return executeTrace(args);
  }
  if (name.includes("MANAGE_CONNECTIONS")) return connectTrace(args);
  if (name.includes("WAIT_FOR_CONNECTIONS")) return waitTrace(args);
  if (name.includes("MANAGE_SKILL") || name.includes("USE_SKILL")) {
    return {
      kind: "skill",
      label: "Using your custom skills",
      doneLabel: "Used your custom skills",
      app: null,
    };
  }
  return {
    kind: "other",
    label: "Using a connected app",
    doneLabel: "Used a connected app",
    app: null,
  };
}

export function composioTraceSummary(
  trace: ComposioTrace,
  isError: boolean,
): string | undefined {
  if (!isError) return undefined;
  return trace.app
    ? `Could not finish the ${trace.app} action`
    : "Could not finish the app action";
}
