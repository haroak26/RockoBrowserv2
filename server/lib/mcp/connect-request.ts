import type { UserMcpServerConfig } from "@shared/schema";

export interface MissingMcpRequest {
  name: string;
  reason: string;
  serverId?: string;
  /** setup asks the user to connect; usage only names an app in a request. */
  kind?: "setup" | "usage";
}

const MCP_HINT = /\b(?:mcp|model context protocol|connectors?)\b/i;
const CONNECT_INTENT =
  /\b(?:connect|set\s*up|setup|hook\s*up|add|enable|link|integrate|install)\b/i;
const USE_INTENT =
  /\b(?:use|using|open|access|read|search|find|list|fetch|get|check|summari[sz]e|send|create|update|delete|move|post|pull|query|look\s*up|grab|sync|upload|download|save|write|work\s+with)\b/i;
const INFORMATIONAL_START =
  /^\s*(?:how|what|why|when|where|who|which|is|are|does|do|can\s+i|should\s+i|explain|compare|tell\s+me)\b/i;
const IMPERATIVE_START =
  /^\s*(?:please\s+)?(?:can\s+you\s+|could\s+you\s+|would\s+you\s+|i\s+want\s+(?:you\s+)?to\s+|i\s+need\s+(?:you\s+)?to\s+)?(?:connect|set\s*up|setup|hook\s*up|add|enable|link|integrate|install)\b/i;

const GENERIC_TARGETS = new Set([
  "a",
  "add",
  "an",
  "api",
  "app",
  "application",
  "account",
  "auth",
  "authentication",
  "button",
  "code",
  "component",
  "connect",
  "connector",
  "context",
  "database",
  "db",
  "documentation",
  "email",
  "emails",
  "feature",
  "file",
  "files",
  "form",
  "enable",
  "hook",
  "install",
  "integrate",
  "integration",
  "internet",
  "link",
  "it",
  "login",
  "mcp",
  "me",
  "model",
  "my",
  "mode",
  "notifications",
  "our",
  "page",
  "payments",
  "protocol",
  "search",
  "server",
  "service",
  "set",
  "sign-in",
  "site",
  "that",
  "them",
  "the",
  "this",
  "tool",
  "up",
  "us",
  "use",
  "using",
  "website",
  "wifi",
]);

const STOP_WORDS = new Set([
  "and",
  "app",
  "api",
  "com",
  "connector",
  "connectors",
  "context",
  "for",
  "http",
  "https",
  "mcp",
  "model",
  "our",
  "protocol",
  "server",
  "servers",
  "the",
  "tool",
  "tools",
  "use",
  "with",
]);

const VENDOR_WORDS = new Set([
  "amazon",
  "api",
  "apple",
  "aws",
  "cloud",
  "google",
  "meta",
  "microsoft",
  "ms",
]);

const VERB =
  "(?:connect(?:\\s+(?:me|us))?(?:\\s+(?:to|with))?|use|using|add|enable|set\\s*up|setup|hook\\s*up|link|integrate|install|open|access|search|read|list|fetch|get|find|summari[sz]e|send|create|update|pull|query|check|work\\s+with)";

const MCP_NAME_PATTERN = new RegExp(
  `\\b${VERB}\\s+(?:(?:my|our|the|a|an)\\s+)?([A-Za-z][A-Za-z0-9&.'’-]*(?:\\s+[A-Za-z][A-Za-z0-9&.'’-]*){0,3}?)\\s+(?:as\\s+(?:an?\\s+)?)?(?:mcp|model\\s+context\\s+protocol|connector|server)\\b`,
  "i",
);

const MCP_FOR_PATTERN =
  /\b(?:connect|add|enable|set\s*up|setup|hook\s*up|install|link|integrate|use|using)\s+(?:(?:an?|the)\s+)?(?:mcp|connector)\s+(?:server\s+)?for\s+(?:(?:my|our|the|a|an)\s+)?([A-Za-z][A-Za-z0-9&.'’-]*(?:\s+[A-Za-z][A-Za-z0-9&.'’-]*){0,2}?)(?=\s+(?:to|with|for|from|in|on|as|so|and|please|account|now)\b|[,.!?]|\s*$)/i;

const STANDALONE_NAME_PATTERN =
  /^\s*(?:please\s+)?(?:(?:my|our|the|a|an)\s+)?([A-Za-z][A-Za-z0-9&.'’-]*(?:\s+[A-Za-z][A-Za-z0-9&.'’-]*){0,3}?)\s+(?:mcp|connector|server)\b/i;

const CONNECT_TO_PATTERN =
  /\bconnect(?:\s+(?:me|us))?\s+(?:to|with)\s+(?:(?:my|our|the|a|an)\s+)?([A-Za-z][A-Za-z0-9&.'’-]*(?:\s+[A-Za-z][A-Za-z0-9&.'’-]*){0,3}?)(?=\s+(?:to|with|for|from|in|on|as|so|and|please|account|now)\b|[,.!?]|\s*$)/i;

function displayName(value: string): string {
  if (/[A-Z]/.test(value)) return value;
  return value
    .split(" ")
    .map((word) =>
      word.length > 0 ? `${word[0].toUpperCase()}${word.slice(1)}` : word,
    )
    .join(" ");
}

function cleanName(raw: string): string | null {
  let name = raw.trim().replace(/\s+/g, " ").replace(/[.,!?;:]+$/, "");
  name = name.replace(/^(?:my|our|the|a|an)\s+/i, "");
  name = name.replace(/^(?:mcp|model context protocol)\s+/i, "");
  name = name.replace(/\s+(?:mcp|model context protocol|connector|server)$/i, "");
  name = name.replace(/\s+(?:to|with|for|from|in|on)\s*$/i, "");
  if (!name) return null;
  if (GENERIC_TARGETS.has(name.toLowerCase())) return null;
  if (name.split(" ").length > 4) return null;
  return displayName(name).slice(0, 60);
}

function requestedName(message: string): string | null {
  for (const pattern of [
    MCP_NAME_PATTERN,
    MCP_FOR_PATTERN,
    CONNECT_TO_PATTERN,
    STANDALONE_NAME_PATTERN,
  ]) {
    const match = pattern.exec(message);
    if (!match?.[1]) continue;
    const name = cleanName(match[1]);
    if (name) return name;
  }
  return null;
}

function significantWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/https?:\/\//g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

function serverMatchesName(
  server: UserMcpServerConfig,
  requested: string,
): boolean {
  const wanted = significantWords(requested);
  if (wanted.length === 0) return false;
  const distinctive = wanted.filter((word) => !VENDOR_WORDS.has(word));
  const tokens = distinctive.length > 0 ? distinctive : wanted;
  const haystack = new Set(significantWords(`${server.name} ${server.url}`));
  return tokens.some((word) => haystack.has(word));
}

export function detectMissingMcpRequest(
  message: string,
  servers: UserMcpServerConfig[],
): MissingMcpRequest | null {
  const text = message.trim();
  if (!text) return null;

  const hasAction = CONNECT_INTENT.test(text) || USE_INTENT.test(text);
  if (!hasAction && !MCP_HINT.test(text)) return null;
  if (INFORMATIONAL_START.test(text) && !IMPERATIVE_START.test(text)) return null;

  const setupIntent =
    IMPERATIVE_START.test(text) || (CONNECT_INTENT.test(text) && MCP_HINT.test(text));
  const name = requestedName(text);
  const enabled = servers.filter((server) => server.enabled);

  if (name) {
    const match = servers.find((server) => serverMatchesName(server, name));
    if (match?.enabled) return null;
    if (match) {
      return {
        name: match.name,
        reason: `${match.name} is configured but turned off.`,
        serverId: match.id,
        kind: "setup",
      };
    }
    return {
      name,
      reason: `${name} isn’t connected to Rocko yet.`,
      kind: setupIntent ? "setup" : "usage",
    };
  }

  if (!MCP_HINT.test(text)) return null;
  if (!hasAction && !IMPERATIVE_START.test(text)) return null;
  if (enabled.length > 0) return null;

  if (servers.length === 1 && servers[0]) {
    return {
      name: servers[0].name,
      reason: `${servers[0].name} is configured but turned off.`,
      serverId: servers[0].id,
      kind: "setup",
    };
  }

  return {
    name: "MCP server",
    reason: "No MCP server is connected to Rocko yet.",
    kind: "setup",
  };
}
