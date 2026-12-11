import { lookup } from "node:dns/promises";

const MAX_BYTES = 1_000_000;
const MAX_TEXT_CHARS = 8_000;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;

export class AgentToolError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "AgentToolError";
    this.status = status;
  }
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return true;
  }
  const [first, second] = parts;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    first >= 224
  );
}

function isPrivateIpv6(address: string): boolean {
  const value = address.toLowerCase();
  if (value === "::" || value === "::1") return true;
  if (value.startsWith("fc") || value.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(value)) return true;
  if (value.startsWith("::ffff:")) return isPrivateIpv4(value.slice(7));
  return false;
}

export async function assertPublicUrl(url: URL): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AgentToolError("Only public http and https pages can be opened.", 400);
  }
  if (url.username || url.password) {
    throw new AgentToolError("That web address is not allowed.", 400);
  }

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) throw new AgentToolError("Enter a valid web address.", 400);

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    if (isPrivateIpv4(host)) throw new AgentToolError("That web address is not allowed.", 400);
    return;
  }
  if (host.includes(":")) {
    if (isPrivateIpv6(host)) throw new AgentToolError("That web address is not allowed.", 400);
    return;
  }
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    throw new AgentToolError("That web address is not allowed.", 400);
  }

  let records: { address: string; family: number }[];
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new AgentToolError("That web address could not be resolved.", 400);
  }
  if (records.length === 0) {
    throw new AgentToolError("That web address could not be resolved.", 400);
  }
  for (const record of records) {
    const isPrivate =
      record.family === 4 ? isPrivateIpv4(record.address) : isPrivateIpv6(record.address);
    if (isPrivate) throw new AgentToolError("That web address is not allowed.", 400);
  }
}

function decodeEntities(value: string): string {
  const codePoint = (raw: string, radix: number): string => {
    const parsed = Number.parseInt(raw, radix);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0x10ffff) return "";
    try {
      return String.fromCodePoint(parsed);
    } catch {
      return "";
    }
  };

  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(hex, 16))
    .replace(/&#(\d+);/g, (_, dec: string) => codePoint(dec, 10))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function htmlToText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const text = decodeEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(?:br|hr)\s*\/?>/gi, "\n")
      .replace(
        /<\/(?:p|div|section|article|main|header|footer|aside|h[1-6]|li|tr|blockquote|pre)>/gi,
        "\n",
      )
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\r/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    title: decodeEntities(titleMatch?.[1] ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200),
    text: text.slice(0, MAX_TEXT_CHARS),
  };
}

async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return (await response.text()).slice(0, MAX_BYTES);

  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    bytes += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (bytes >= MAX_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return text + decoder.decode();
}

function timeoutSignal(signal?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  timer.unref?.();
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    },
  };
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
}

export async function fetchPageText(
  value: string,
  signal?: AbortSignal,
): Promise<FetchedPage> {
  let current: URL;
  try {
    current = new URL(value.trim());
  } catch {
    throw new AgentToolError("Enter a valid web address.", 400);
  }
  if (current.protocol !== "http:" && current.protocol !== "https:") {
    throw new AgentToolError("Only public http and https pages can be opened.", 400);
  }

  const timeout = timeoutSignal(signal);
  try {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      await assertPublicUrl(current);
      const response = await fetch(current, {
        redirect: "manual",
        signal: timeout.signal,
        headers: {
          "User-Agent": "Rocko/1.0 (+https://askrocko.com)",
          Accept:
            "text/html,application/xhtml+xml,text/plain,application/json;q=0.8,*/*;q=0.5",
          "Accept-Language": "en",
        },
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) throw new AgentToolError("That page redirected without a destination.", 502);
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) {
        throw new AgentToolError(`That page returned ${response.status}.`, response.status);
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (contentType && !/text\/|application\/(?:json|xml|xhtml)/.test(contentType)) {
        throw new AgentToolError("That page is not readable text.", 415);
      }

      const body = await readLimited(response);
      if (/json|xml/.test(contentType) && !contentType.includes("html")) {
        return {
          url: current.toString(),
          title: current.hostname,
          text: body.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_CHARS),
        };
      }

      const parsed = htmlToText(body);
      return {
        url: current.toString(),
        title: parsed.title || current.hostname,
        text: parsed.text,
      };
    }
    throw new AgentToolError("That page redirected too many times.", 400);
  } finally {
    timeout.done();
  }
}
