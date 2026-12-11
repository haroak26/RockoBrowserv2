export interface ClockResult {
  ok: boolean;
  timezone: string;
  iso: string;
  date: string;
  time: string;
  weekday: string;
  unix: number;
  offsetDays: number;
  error?: string;
}

function validTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function clock(timezone?: string, offsetDays = 0): ClockResult {
  const requested = (timezone ?? "UTC").trim() || "UTC";
  const zone = validTimezone(requested) ? requested : "UTC";
  const days = Number.isFinite(offsetDays) ? Math.max(-3650, Math.min(3650, offsetDays)) : 0;
  const now = new Date(Date.now() + days * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    ok: true,
    timezone: zone,
    iso: now.toISOString(),
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
    weekday: get("weekday"),
    unix: Math.floor(now.getTime() / 1000),
    offsetDays: days,
    ...(zone !== requested
      ? { error: `Unknown timezone '${requested}', using UTC.` }
      : {}),
  };
}
