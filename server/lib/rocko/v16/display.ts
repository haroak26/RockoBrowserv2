import type { StepDisplay } from "@shared/rocko-v16/events";

const RAW_NAME =
  /\b(?:mcp|composio|googlecalendar|googledrive|googleslides|gmail|googletasks|google_maps|notion|slack|github|figma|reddit|hackernews|magicslides)_[a-z0-9_]+\b/gi;

const INTERNAL_WORD = /\b(?:composio|harness)\b/gi;

function collapse(value: string): string {
  return value.replace(/[ \t\r\f\v]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export function sanitizeText(value: string, max = 2_000): string {
  let text = String(value ?? "");
  text = text.replace(RAW_NAME, "connected app");
  text = text.replace(/\bmcp_[a-z0-9_]+\b/gi, "connected app");
  text = text.replace(/\bCOMPOSIO_[A-Z0-9_]+\b/g, "connected app");
  text = text.replace(INTERNAL_WORD, "connected app");
  text = text.replace(/\bMCP\b/g, "connected app");
  text = text.replace(/```json[\s\S]*?```/gi, "");
  text = text.replace(/\{\s*"(?:type|properties|required|tool_slug|input_schema)"[\s\S]{0,800}?\}/gi, "");
  text = collapse(text);
  if (text.length > max) {
    const cut = text.slice(0, max);
    const boundary = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
    text = `${(boundary > max * 0.6 ? cut.slice(0, boundary + 1) : cut).trimEnd()}…`;
  }
  return text;
}

export function taskTitle(raw: string, fallback = "Handle the request"): string {
  let title = sanitizeText(String(raw ?? ""), 80)
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/[.;:,]+$/, "").trim();
  if (!title) title = fallback;
  if (title.length > 80) title = `${title.slice(0, 77).trimEnd()}…`;
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function humanizeIdentifier(value: string): string {
  const words = String(value ?? "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  if (words.length === 0) return "Connected app";
  return words
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(" ");
}

export function stepDisplay(input: {
  title: string;
  titleDone?: string;
  subtitle?: string;
  detail?: string;
  icon?: string;
}): StepDisplay {
  return {
    title: sanitizeText(input.title, 120),
    ...(input.titleDone ? { titleDone: sanitizeText(input.titleDone, 120) } : {}),
    ...(input.subtitle ? { subtitle: sanitizeText(input.subtitle, 200) } : {}),
    ...(input.detail ? { detail: sanitizeText(input.detail, 300) } : {}),
    ...(input.icon ? { icon: input.icon } : {}),
  };
}

export function displayTitle(display: StepDisplay, done: boolean): string {
  if (done && display.titleDone) return display.titleDone;
  return done ? pastTense(display.title) : display.title;
}

function pastTense(title: string): string {
  const first = title.split(/\s+/)[0]?.toLowerCase() ?? "";
  const rest = title.split(/\s+/).slice(1).join(" ");
  if (!rest) return title;
  if (first.endsWith("ing")) {
    const stem = first.slice(0, -3);
    return `${stem}${stem.endsWith("e") ? "d" : "ed"} ${rest}`;
  }
  return `Finished ${rest}`;
}

export function sanitizeReasoning(value: string, max = 12_000): string {
  let text = String(value ?? "");
  text = text.replace(RAW_NAME, "connected app");
  text = text.replace(/\bmcp_[a-z0-9_]+\b/gi, "connected app");
  text = text.replace(/\bCOMPOSIO_[A-Z0-9_]+\b/g, "connected app");
  text = text.replace(/\b(?:COMPOSIO|MCP)\b/g, "connected app");
  text = text.replace(/\{\s*"(?:type|properties|required|tool_slug|input_schema)"[\s\S]{0,600}?\}/gi, "");
  if (text.length > max) text = `${text.slice(0, max).trimEnd()}…`;
  return text.trim();
}

export function commentaryText(value: string, max: number): string {
  const text = sanitizeText(value, max)
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}
