import { PRIVACY_PROTOCOL_NAME } from "./protocols";

export type SensitiveCategory =
  | "payment-card"
  | "bank-account"
  | "phone"
  | "api-key"
  | "credential"
  | "private-key"
  | "government-id"
  | "address";

export interface SensitiveFinding {
  category: SensitiveCategory;
  message: string;
}

export const SENSITIVE_MESSAGE =
  `${PRIVACY_PROTOCOL_NAME} blocked this message because it looks like it contains private information. Remove card or bank details, API keys, phone numbers, addresses, or ID numbers before sending.`;

const HOMOGLYPHS: Record<string, string> = {
  "а": "a",
  "е": "e",
  "о": "o",
  "р": "p",
  "с": "c",
  "х": "x",
  "у": "y",
  "і": "i",
  "ѕ": "s",
  "А": "A",
  "Е": "E",
  "О": "O",
  "Р": "P",
  "С": "C",
  "Х": "X",
  "У": "Y",
  "І": "I",
  "Ѕ": "S",
};

function normalizeSensitive(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[аеорсхуіѕАЕОРСХУІЅ]/g, (char) => HOMOGLYPHS[char] ?? char);
}

const OUTPUT_SECRET_CATEGORIES = new Set<SensitiveCategory>([
  "payment-card",
  "bank-account",
  "api-key",
  "credential",
  "private-key",
]);

const SYSTEM_PROMPT_MARKERS = [
  "you are rocko, a general-purpose ai assistant",
  "never invent facts, sources, customer details",
  "marco_search_prompt",
];

export interface OutputSafetyFinding {
  reason: "private-data" | "system-prompt";
  category?: SensitiveCategory;
}

export function detectOutputLeak(text: string): OutputSafetyFinding | null {
  if (!text) return null;
  const normalized = normalizeSensitive(text);
  const sensitive = detectSensitiveContent(normalized);
  if (sensitive && OUTPUT_SECRET_CATEGORIES.has(sensitive.category)) {
    return { reason: "private-data", category: sensitive.category };
  }
  const lower = normalized.toLowerCase();
  if (SYSTEM_PROMPT_MARKERS.some((marker) => lower.includes(marker))) {
    return { reason: "system-prompt" };
  }
  return null;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

function hasPaymentCard(text: string): boolean {
  const candidates = /\b(?:\d[ -]?){12,18}\d\b/g;
  let match: RegExpExecArray | null;
  while ((match = candidates.exec(text))) {
    const raw = match[0];
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) continue;
    if (luhnValid(digits)) return true;
    if (/[ -]/.test(raw)) return true;
    if (digits.length === 16 && /^[3456]/.test(digits)) return true;
    if (digits.length === 15 && /^3[47]/.test(digits)) return true;
  }
  return false;
}

function ibanValid(value: string): boolean {
  const compact = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits =
      char >= "0" && char <= "9" ? char : String(char.charCodeAt(0) - 55);
    for (const digit of digits) {
      remainder = (remainder * 10 + digit.charCodeAt(0) - 48) % 97;
    }
  }
  return remainder === 1;
}

function hasIban(text: string): boolean {
  const candidates = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g;
  let match: RegExpExecArray | null;
  while ((match = candidates.exec(text))) {
    if (ibanValid(match[0])) return true;
  }
  return false;
}

const API_KEY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
];

const CREDENTIAL_PATTERNS = [
  /\b(?:api[_\s-]?key|secret[_\s-]?key|access[_\s-]?token|auth[_\s-]?token|password|passwd|bearer)\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{8,}/i,
  /\baws[_\s-]?(?:secret[_\s-]?access[_\s-]?key|access[_\s-]?key[_\s-]?id)\s*[:=]\s*[A-Za-z0-9/+=]{16,}/i,
];

const PAYMENT_DETAIL_PATTERNS = [
  /\b(?:cvv|cvc|csv|cid|csc)\s*[:#=]?\s*\d{3,4}\b/i,
  /\b(?:exp(?:iry|iration)?(?:\s*date)?|valid\s*(?:thru|until)|expires)\s*[:#=]?\s*(?:0[1-9]|1[0-2])\s*[/-]\s*\d{2,4}\b/i,
];

const BANK_PATTERNS = [
  /\b(?:iban|swift|bic|sort\s*code|routing\s*(?:number|no)|account\s*(?:number|no)|bank\s*account)\s*[:#=]?\s*[A-Z0-9][A-Z0-9 -]{5,}/i,
];

const PHONE_PATTERNS = [
  /\+\d{1,3}[\s().-]*(?:\d[\s().-]*){7,14}\d/,
  /\b\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b/,
  /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/,
  /\b0\d{2,4}[\s-]\d{3,4}[\s-]?\d{3,4}\b/,
  /\b07\d{3}[\s-]?\d{6}\b/,
];

const ID_PATTERNS = [
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b(?:ssn|social security|national\s*id|tax\s*id)\s*[:#=]?\s*\d{3,}\b/i,
  /\bpassport\s*(?:number|no|#)?\s*[:=]?\s*[A-Z0-9]{6,9}\b/i,
  /\b(?:date of birth|dob)\s*[:=]?\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/i,
  /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/,
];

const ADDRESS_PATTERNS = [
  /\b\d{1,6}[A-Za-z]?\s+(?:[A-Za-z0-9'.-]+\s+){1,4}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|way|place|pl|terrace|ter|close|crescent|cres|highway|hwy|parkway|pkwy|square|sq)\b/i,
  /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/,
  /\b(?:zip|postal code)\s*[:#]?\s*\d{5}(?:-\d{4})?\b/i,
  /\bP\.?O\.?\s*Box\s+\d+\b/i,
];

function matchesAny(patterns: RegExp[], text: string): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function detectSensitiveContent(text: string): SensitiveFinding | null {
  if (!text) return null;
  const normalized = normalizeSensitive(text);

  if (hasPaymentCard(normalized) || matchesAny(PAYMENT_DETAIL_PATTERNS, normalized)) {
    return { category: "payment-card", message: SENSITIVE_MESSAGE };
  }
  if (matchesAny(API_KEY_PATTERNS, normalized)) {
    return { category: "api-key", message: SENSITIVE_MESSAGE };
  }
  if (matchesAny(CREDENTIAL_PATTERNS, normalized)) {
    return { category: "credential", message: SENSITIVE_MESSAGE };
  }
  if (hasIban(normalized) || matchesAny(BANK_PATTERNS, normalized)) {
    return { category: "bank-account", message: SENSITIVE_MESSAGE };
  }
  if (matchesAny(ID_PATTERNS, normalized)) {
    return { category: "government-id", message: SENSITIVE_MESSAGE };
  }
  if (matchesAny(PHONE_PATTERNS, normalized)) {
    return { category: "phone", message: SENSITIVE_MESSAGE };
  }
  if (matchesAny(ADDRESS_PATTERNS, normalized)) {
    return { category: "address", message: SENSITIVE_MESSAGE };
  }
  return null;
}
