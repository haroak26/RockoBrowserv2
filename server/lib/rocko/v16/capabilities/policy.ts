import type { CapabilityRisk } from "./types";

const DESTRUCTIVE =
  /\b(?:delete|remove|cancel|archive|trash|destroy|revoke|unshare|drop|purge)\b/i;
const WRITE = /\b(?:create|add|insert|send|update|edit|post|upload|share|invite|schedule|book|move|copy|reply|forward|set|write|save|rename|complete)\b/i;
const LOCAL = /\b(?:draft|preview|render|generate)\b/i;
const READ =
  /\b(?:read|search|list|get|find|fetch|lookup|inspect|view|download|check|describe|query|retrieve)\b/i;

export function inferRisk(input: {
  name: string;
  description: string;
  annotations?: { readOnly?: boolean; destructive?: boolean };
}): CapabilityRisk {
  if (input.annotations?.destructive) return "destructive";
  if (input.annotations?.readOnly) return "read";
  const text = `${input.name} ${input.description}`;
  if (DESTRUCTIVE.test(text)) return "destructive";
  if (WRITE.test(text)) return "write_external";
  if (LOCAL.test(text)) return "write_local";
  if (READ.test(text)) return "read";
  return "write_external";
}

export function confirmationRequired(risk: CapabilityRisk): boolean {
  return risk === "write_external" || risk === "destructive";
}

const PROVIDER_PREFIX = /^(?:mcp|composio|googledrive|googlecalendar|googleslides|gmail|notion|slack|github|figma|reddit|hackernews|magicslides)[_-]+/i;

export function cleanModelName(value: string, fallback = "connected_app"): string {
  let name = String(value ?? "");
  while (PROVIDER_PREFIX.test(name)) name = name.replace(PROVIDER_PREFIX, "");
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64)
    .replace(/_+$/g, "");
  return clean || fallback;
}
