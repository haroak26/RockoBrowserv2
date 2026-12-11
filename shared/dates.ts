const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const MONTH_PATTERN =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

/** Formats a date as the product-standard dd/mm/yy (day first, year last). */
export function formatUserDate(value: Date | string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${day}/${month}/${year}`;
}

/** Today's date in dd/mm/yy, the format the assistant must always use. */
export function todayUserDate(now: Date = new Date()): string {
  return formatUserDate(now);
}

function validDate(day: number, month: number, year: number): boolean {
  if (day < 1 || day > 31 || month < 1 || month > 12) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function userDate(day: number, month: number, year: number): string | null {
  const fullYear = year < 100 ? 2000 + year : year;
  if (!validDate(day, month, fullYear)) return null;
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${String(
    fullYear,
  ).slice(-2)}`;
}

function monthNumber(name: string): number {
  return MONTHS[name.toLowerCase()] ?? 0;
}

function normalizeSegment(segment: string): string {
  let output = segment;

  output = output.replace(
    /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?=T\d{1,2}:\d{2})/g,
    (match, year: string, month: string, day: string) => {
      const formatted = userDate(Number(day), Number(month), Number(year));
      return formatted ?? match;
    },
  );

  output = output.replace(
    /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/g,
    (match, year: string, month: string, day: string) => {
      const formatted = userDate(Number(day), Number(month), Number(year));
      return formatted ?? match;
    },
  );

  output = output.replace(
    /\b(\d{1,2})[-/](\d{1,2})[-/](\d{4}|\d{2})\b/g,
    (match, day: string, month: string, year: string) => {
      if (Number(day) > 31 || Number(month) > 12) return match;
      const formatted = userDate(Number(day), Number(month), Number(year));
      return formatted ?? match;
    },
  );

  output = output.replace(
    new RegExp(`\\b(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"),
    (match, month: string, day: string, year: string) => {
      const formatted = userDate(Number(day), monthNumber(month), Number(year));
      return formatted ?? match;
    },
  );

  output = output.replace(
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN}),?\\s+(\\d{4})\\b`, "gi"),
    (match, day: string, month: string, year: string) => {
      const formatted = userDate(Number(day), monthNumber(month), Number(year));
      return formatted ?? match;
    },
  );

  return output;
}

/**
 * Rewrites user-facing dates to dd/mm/yy. Code fences, inline code and URLs
 * are left alone so versions, expressions and links never get mangled.
 */
export function normalizeUserDates(text: string): string {
  const raw = String(text ?? "");
  if (!raw) return raw;
  const parts = raw.split(/(```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+)/g);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return normalizeSegment(part);
    })
    .join("");
}
