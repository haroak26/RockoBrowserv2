import type {
  UserRoutineConfig,
  UserRoutineSchedule,
} from "@shared/schema";

export type Routine = UserRoutineConfig;
export type RoutineSchedule = UserRoutineSchedule;

export const ROUTINE_SCHEDULE_LABELS: Record<RoutineSchedule, string> = {
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Every week",
};

export interface RoutineInput {
  name: string;
  description: string;
  prompt: string;
  schedule: RoutineSchedule;
  time: string;
  timeZone?: string;
  enabled?: boolean;
}

export class RoutineApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => null)) as
    | (T & { message?: string })
    | null;
  if (!response.ok) {
    throw new RoutineApiError(
      body?.message || "Something went wrong. Please try again.",
      response.status,
    );
  }
  return body as T;
}

const CACHE_KEY = "rocko.routines.cache.v1";

/** Synchronous cache for chrome that renders outside the routines pages. */
export function readCachedRoutine(id: string): Routine | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return null;
    return (
      (parsed as Routine[]).find((routine) => routine?.id === id) ?? null
    );
  } catch {
    return null;
  }
}

export function rememberRoutines(routines: Routine[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(routines.slice(0, 20)));
  } catch {
    // Cache only; the API remains the source of truth.
  }
}

export function rememberRoutine(routine: Routine): void {
  if (typeof window === "undefined") return;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]");
    const list = Array.isArray(parsed) ? (parsed as Routine[]) : [];
    const next = [routine, ...list.filter((entry) => entry?.id !== routine.id)].slice(0, 20);
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // Cache only.
  }
}

export function forgetRoutine(id: string): void {
  if (typeof window === "undefined") return;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]");
    const list = Array.isArray(parsed) ? (parsed as Routine[]) : [];
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify(list.filter((entry) => entry?.id !== id)),
    );
  } catch {
    // Cache only.
  }
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export async function fetchRoutines(): Promise<Routine[]> {
  const body = await request<{ routines: Routine[] }>("/api/routines");
  const routines = body.routines ?? [];
  rememberRoutines(routines);
  return routines;
}

export async function fetchRoutine(id: string): Promise<Routine> {
  const body = await request<{ routine: Routine }>(
    `/api/routines/${encodeURIComponent(id)}`,
  );
  rememberRoutine(body.routine);
  return body.routine;
}

export async function createRoutine(input: RoutineInput): Promise<Routine> {
  const body = await request<{ routine: Routine }>("/api/routines", {
    method: "POST",
    body: JSON.stringify({ ...input, timeZone: input.timeZone ?? browserTimeZone() }),
  });
  rememberRoutine(body.routine);
  return body.routine;
}

export async function updateRoutine(
  id: string,
  input: RoutineInput,
): Promise<Routine> {
  const body = await request<{ routine: Routine }>(
    `/api/routines/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      body: JSON.stringify({ ...input, timeZone: input.timeZone ?? browserTimeZone() }),
    },
  );
  rememberRoutine(body.routine);
  return body.routine;
}

export async function deleteRoutine(id: string): Promise<void> {
  await request<{ ok: boolean }>(`/api/routines/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  forgetRoutine(id);
}

export async function runRoutineNow(id: string): Promise<void> {
  await request<{ queued: boolean }>(
    `/api/routines/${encodeURIComponent(id)}/run`,
    { method: "POST" },
  );
}

export function routineNextRunLabel(routine: Routine): string {
  const date = new Date(routine.nextRunAt);
  if (Number.isNaN(date.getTime())) return routine.time;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: routine.timeZone || undefined,
  }).format(date);
}

export function routineLastRunLabel(routine: Routine): string {
  if (!routine.lastRunAt) return "Not run yet";
  const date = new Date(routine.lastRunAt);
  if (Number.isNaN(date.getTime())) return routine.lastStatus ?? "Not run yet";
  const when = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: routine.timeZone || undefined,
  }).format(date);
  if (routine.lastStatus === "success") return `Ran ${when}`;
  if (routine.lastStatus === "missing-connections") return `Missing apps · ${when}`;
  if (routine.lastStatus === "failed") return `Failed · ${when}`;
  return `Ran ${when}`;
}
