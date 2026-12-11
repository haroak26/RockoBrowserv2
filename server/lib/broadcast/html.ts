import { EMAIL_BASE_FONT, EMAIL_MONO_FONT } from "@shared/email-layout";

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "div",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "a",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "blockquote",
  "code",
  "pre",
]);

const VOID_TAGS = new Set(["br"]);

const TAG_STYLES: Record<string, string> = {
  p: `margin:0 0 16px;font-family:${EMAIL_BASE_FONT};font-size:15px;font-weight:400;color:#444444;line-height:1.65`,
  div: `font-family:${EMAIL_BASE_FONT};font-size:15px;font-weight:400;color:#444444;line-height:1.65`,
  span: `font-family:${EMAIL_BASE_FONT};font-size:15px;font-weight:400;color:#444444;line-height:1.65`,
  strong: "font-weight:700",
  b: "font-weight:700",
  em: "font-style:italic",
  i: "font-style:italic",
  u: "text-decoration:underline",
  s: "text-decoration:line-through",
  strike: "text-decoration:line-through",
  a: "color:#111111;text-decoration:underline",
  ul: "margin:0 0 16px;padding-left:22px",
  ol: "margin:0 0 16px;padding-left:22px",
  li: `margin:0 0 6px;font-family:${EMAIL_BASE_FONT};font-size:15px;font-weight:400;color:#444444;line-height:1.65`,
  h1: `margin:0 0 12px;font-family:${EMAIL_BASE_FONT};font-size:22px;font-weight:400;color:#000000;line-height:1.3`,
  h2: `margin:0 0 10px;font-family:${EMAIL_BASE_FONT};font-size:19px;font-weight:400;color:#000000;line-height:1.35`,
  h3: `margin:0 0 8px;font-family:${EMAIL_BASE_FONT};font-size:16px;font-weight:700;color:#000000;line-height:1.4`,
  blockquote: `margin:0 0 16px;padding:2px 0 2px 14px;border-left:2px solid #e5e5e5;font-family:${EMAIL_BASE_FONT};font-size:15px;color:#52525b;line-height:1.65`,
  code: `padding:2px 6px;border-radius:4px;background:#f4f4f5;font-family:${EMAIL_MONO_FONT};font-size:13px;color:#111111`,
  pre: `margin:0 0 16px;padding:12px 14px;border-radius:8px;background:#f4f4f5;font-family:${EMAIL_MONO_FONT};font-size:13px;color:#111111;line-height:1.55;white-space:pre-wrap`,
};

export type BroadcastTokenValues = {
  firstName: string;
  email: string;
  workspaceName: string;
};

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function escapeBroadcastHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeTextSegment(value: string): string {
  return value.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeHref(value: string): string | null {
  const trimmed = value.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return null;
  try {
    if (/^mailto:/i.test(trimmed)) return trimmed;
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function attributeValue(attributes: string, name: string): string | null {
  const match = attributes.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"),
  );
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

/** Sanitises editor HTML and adds email-safe inline styles. */
export function sanitizeBroadcastHtml(input: string): string {
  const cleaned = String(input ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\s*(script|style|iframe|object|embed|link|meta|form|input|textarea|select|button)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|style|iframe|object|embed|link|meta|form|input|textarea|select|button)\b[^>]*\/?>/gi, "");

  const tagPattern = /<\/?([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  const output: string[] = [];
  const openTags: string[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = tagPattern.exec(cleaned)) !== null) {
    output.push(escapeTextSegment(cleaned.slice(cursor, match.index)));
    cursor = tagPattern.lastIndex;
    const closing = match[0].startsWith("</");
    const tag = match[1].toLowerCase();
    const attributes = match[2] ?? "";

    if (!ALLOWED_TAGS.has(tag)) continue;

    if (closing) {
      const open = openTags.pop();
      if (open) output.push(`</${open}>`);
      continue;
    }

    if (VOID_TAGS.has(tag)) {
      output.push(tag === "br" ? "<br />" : `<${tag} />`);
      continue;
    }

    if (tag === "a") {
      const href = safeHref(attributeValue(attributes, "href") ?? "");
      if (href) {
        output.push(`<a href="${escapeAttribute(href)}" style="${TAG_STYLES.a}">`);
        openTags.push("a");
      } else {
        output.push(`<span style="${TAG_STYLES.span}">`);
        openTags.push("span");
      }
      continue;
    }

    const style = TAG_STYLES[tag];
    output.push(style ? `<${tag} style="${style}">` : `<${tag}>`);
    openTags.push(tag);
  }

  output.push(escapeTextSegment(cleaned.slice(cursor)));

  while (openTags.length > 0) {
    output.push(`</${openTags.pop()}>`);
  }

  return output.join("");
}

function replaceTokens(
  value: string,
  values: BroadcastTokenValues,
  escape: (input: string) => string,
): string {
  const tokens: Record<string, string> = {
    first_name: values.firstName,
    email: values.email,
    workspace_name: values.workspaceName,
  };
  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, token: string) => {
    const replacement = tokens[token];
    return replacement === undefined ? match : escape(replacement);
  });
}

export function resolveBroadcastText(value: string, values: BroadcastTokenValues): string {
  return replaceTokens(value ?? "", values, (input) => input);
}

export function resolveBroadcastHtml(value: string, values: BroadcastTokenValues): string {
  return replaceTokens(value ?? "", values, escapeBroadcastHtml);
}
