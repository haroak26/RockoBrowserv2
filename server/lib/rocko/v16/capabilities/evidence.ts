import type { Evidence } from "@shared/rocko-v16/events";

const MAX_EVIDENCE = 12;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function isUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function idLabel(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function collectFrom(
  value: unknown,
  out: Evidence[],
  depth: number,
  seen: Set<string>,
): void {
  if (out.length >= MAX_EVIDENCE || depth > 4) return;
  if (typeof value === "string") {
    if (isUrl(value) && !seen.has(value)) {
      seen.add(value);
      out.push({ kind: "url", label: "Link", value: value.slice(0, 500) });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, 20)) collectFrom(entry, out, depth + 1, seen);
    return;
  }
  if (!isRecord(value)) return;

  for (const [key, entry] of Object.entries(value).slice(0, 60)) {
    if (out.length >= MAX_EVIDENCE) return;
    const lower = key.toLowerCase();
    if (
      lower === "id" ||
      lower.endsWith("_id") ||
      lower === "eventid" ||
      lower === "messageid" ||
      lower === "threadid" ||
      lower === "htmlLink".toLowerCase() ||
      lower === "webviewlink" ||
      lower === "downloadurl" ||
      lower === "url"
    ) {
      const text = stringValue(entry);
      if (text && !seen.has(`${key}:${text}`)) {
        seen.add(`${key}:${text}`);
        const url = isUrl(text);
        out.push({
          kind: url ? "url" : lower.includes("thread") ? "thread" : lower.includes("message") ? "message" : "id",
          label: idLabel(key),
          value: text.slice(0, 500),
        });
        continue;
      }
    }
    if (
      (lower === "success" || lower === "successful" || lower === "ok") &&
      entry === true &&
      !seen.has("success:true")
    ) {
      seen.add("success:true");
      out.push({ kind: "success", label: "Result", value: "Verified success" });
      continue;
    }
    if (
      (lower === "recipients" || lower === "attendees" || lower === "to" || lower === "cc" || lower === "bcc") &&
      Array.isArray(entry)
    ) {
      for (const recipient of entry.slice(0, 10)) {
        const text =
          typeof recipient === "string"
            ? recipient
            : isRecord(recipient)
              ? stringValue(recipient.email) ?? stringValue(recipient.address)
              : null;
        if (text && !seen.has(`recipient:${text}`)) {
          seen.add(`recipient:${text}`);
          out.push({ kind: "recipient", label: "Recipient", value: text.slice(0, 200) });
        }
      }
      continue;
    }
    if (isRecord(entry) || Array.isArray(entry)) {
      collectFrom(entry, out, depth + 1, seen);
      continue;
    }
    if (
      (lower.includes("count") || lower.endsWith("_total") || lower === "total") &&
      typeof entry === "number"
    ) {
      const text = String(entry);
      if (!seen.has(`${key}:${text}`)) {
        seen.add(`${key}:${text}`);
        out.push({ kind: "count", label: idLabel(key), value: text });
      }
    }
  }
}

export function extractEvidence(result: unknown): Evidence[] {
  const out: Evidence[] = [];
  collectFrom(result, out, 0, new Set());
  return out.slice(0, MAX_EVIDENCE);
}

export function recipientValues(args: Record<string, unknown>): string[] {
  const values = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
      values.add(value.trim().toLowerCase());
    } else if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
    } else if (isRecord(value)) {
      for (const entry of Object.values(value)) visit(entry);
    }
  };
  for (const key of [
    "to",
    "cc",
    "bcc",
    "recipients",
    "recipient",
    "attendees",
    "invitees",
    "emails",
    "email",
  ]) {
    if (key in args) visit(args[key]);
  }
  return [...values].slice(0, 20);
}

export function resultEchoesRecipients(result: unknown, recipients: string[]): boolean {
  if (recipients.length === 0) return true;
  const haystack = JSON.stringify(result ?? "").toLowerCase();
  return recipients.every((recipient) =>
    haystack.includes(recipient) || haystack.includes(recipient.split("@")[0] ?? recipient),
  );
}

export function verifiedWrite(input: {
  risk: "read" | "write_local" | "write_external" | "destructive";
  evidence: Evidence[];
  result: unknown;
  args: Record<string, unknown>;
  ok: boolean;
}): {
  ok: boolean;
  evidence: Evidence[];
  error?: string;
  warning?: string;
  ambiguous?: boolean;
} {
  const recipients = recipientValues(input.args);
  const echo = resultEchoesRecipients(input.result, recipients);
  const evidence = [...input.evidence];
  if (recipients.length > 0 && echo) {
    for (const recipient of recipients.slice(0, 6)) {
      if (!evidence.some((item) => item.kind === "recipient" && item.value === recipient)) {
        evidence.push({ kind: "recipient", label: "Recipient", value: recipient });
      }
    }
  }
  if (!input.ok) {
    return {
      ok: false,
      evidence,
      error: "The action reported a failure.",
      ...(evidence.length > 0
        ? {
            ambiguous: true,
            warning:
              "The action may have completed. Verify it with a read action before considering a retry.",
          }
        : {}),
    };
  }
  if (input.risk === "read" || input.risk === "write_local") {
    return { ok: true, evidence };
  }
  if (evidence.length === 0) {
    return {
      ok: false,
      evidence,
      error: "The action finished without a verifiable result.",
      ambiguous: true,
      warning:
        "The action may have completed. Verify it with a read action before considering a retry.",
    };
  }
  if (!echo) {
    return {
      ok: true,
      evidence,
      warning:
        "The result did not confirm the recipients. Do not resend. Verify the result with a read action if needed.",
    };
  }
  return { ok: true, evidence };
}

export function evidenceDigest(evidence: Evidence[]): string {
  return evidence
    .slice(0, MAX_EVIDENCE)
    .map((item) => `${item.label}: ${item.value}`)
    .join(" · ");
}

export function hasWriteEvidence(evidence: Evidence[]): boolean {
  return evidence.some(
    (item) =>
      item.kind === "id" ||
      item.kind === "url" ||
      item.kind === "message" ||
      item.kind === "thread" ||
      item.kind === "success" ||
      item.kind === "recipient",
  );
}
