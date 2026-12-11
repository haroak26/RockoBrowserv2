import { randomUUID } from "node:crypto";
import type {
  User,
  UserRoutineConfig,
  UserRoutineSchedule,
  UserUiPreferences,
} from "@shared/schema";
import { fixTypos } from "@shared/typos";
import { storage } from "../../storage";
import { sendSystemEmail } from "../../email";
import { enqueueJob, registerJobHandler } from "../jobs";
import { enabledUserMcpServers } from "../mcp/user-servers";
import {
  composioConnectedToolkits,
  composioConnectorServer,
  composioToolkit,
  detectRequiredComposioToolkits,
} from "../composio";
import { getChatPipeline, selectedPipelineId } from "./index";
import { createPipelineMetrics, type PipelineContext } from "./shared/types";

const MAX_ROUTINES = 15;
const RUN_TIMEOUT_MS = 5 * 60_000;
const RESULT_MAX = 20_000;

export interface RoutineInput {
  name?: unknown;
  description?: unknown;
  prompt?: unknown;
  schedule?: unknown;
  time?: unknown;
  timeZone?: unknown;
  enabled?: unknown;
}

const SCHEDULES: UserRoutineSchedule[] = ["daily", "weekdays", "weekly"];

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function validTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validTimeZone(value: string): string {
  if (!value) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return value;
  } catch {
    return "UTC";
  }
}

function scheduleOf(value: unknown): UserRoutineSchedule {
  return SCHEDULES.includes(value as UserRoutineSchedule)
    ? (value as UserRoutineSchedule)
    : "daily";
}

function readRoutines(user: User | null | undefined): UserRoutineConfig[] {
  const list = user?.uiPreferences?.routines;
  return Array.isArray(list)
    ? list.filter(
        (routine): routine is UserRoutineConfig =>
          Boolean(routine?.id && routine?.name && routine?.prompt),
      )
    : [];
}

async function persistRoutines(
  userId: string,
  routines: UserRoutineConfig[],
): Promise<void> {
  const user = await storage.getUserById(userId);
  if (!user) throw new Error("User not found");
  const preferences: UserUiPreferences = {
    ...(user.uiPreferences ?? {}),
    routines: routines.slice(0, MAX_ROUTINES),
  };
  await storage.updateUser(userId, { uiPreferences: preferences });
}

export async function listUserRoutines(userId: string): Promise<UserRoutineConfig[]> {
  const user = await storage.getUserById(userId);
  return readRoutines(user).sort((left, right) =>
    left.nextRunAt.localeCompare(right.nextRunAt),
  );
}

export async function getUserRoutine(
  userId: string,
  routineId: string,
): Promise<UserRoutineConfig | null> {
  const user = await storage.getUserById(userId);
  return readRoutines(user).find((routine) => routine.id === routineId) ?? null;
}

function normalizeTime(value: unknown): string {
  const raw = text(value, 5);
  return validTime(raw) ? raw : "09:00";
}

function normalizeSchedule(value: unknown): UserRoutineSchedule {
  return scheduleOf(value);
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
  };
}

function zonedDateToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const parts = zonedParts(guess, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

function weekdayOf(createdAt: string, timeZone: string): number {
  const date = new Date(createdAt);
  const parts = zonedParts(date, timeZone);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

/** Next occurrence of the routine's local schedule at or after `from`. */
export function nextRoutineRun(
  routine: Pick<UserRoutineConfig, "schedule" | "time" | "timeZone" | "createdAt">,
  from = new Date(),
): Date {
  const timeZone = validTimeZone(routine.timeZone);
  const [hour, minute] = normalizeTime(routine.time)
    .split(":")
    .map((value) => Number(value));
  const now = zonedParts(from, timeZone);
  const weeklyWeekday = weekdayOf(routine.createdAt, timeZone);

  for (let offset = 0; offset <= 8; offset += 1) {
    const day = new Date(Date.UTC(now.year, now.month - 1, now.day + offset));
    const weekday = day.getUTCDay();
    if (routine.schedule === "weekdays" && (weekday === 0 || weekday === 6)) {
      continue;
    }
    if (routine.schedule === "weekly" && weekday !== weeklyWeekday) {
      continue;
    }
    const candidate = zonedDateToUtc(
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      hour,
      minute,
      timeZone,
    );
    if (candidate.getTime() > from.getTime()) return candidate;
  }
  return new Date(from.getTime() + 24 * 60 * 60_000);
}

function routineFromInput(
  input: RoutineInput,
  existing?: UserRoutineConfig,
): UserRoutineConfig {
  const now = new Date().toISOString();
  const name = fixTypos(text(input.name, 80) || existing?.name || "New routine");
  const description = fixTypos(
    input.description === undefined
      ? existing?.description ?? ""
      : text(input.description, 400),
  );
  const prompt = fixTypos(text(input.prompt, 4_000) || existing?.prompt || "");
  const schedule =
    input.schedule === undefined
      ? existing?.schedule ?? "daily"
      : normalizeSchedule(input.schedule);
  const time =
    input.time === undefined
      ? existing?.time ?? "09:00"
      : normalizeTime(input.time);
  const timeZone =
    input.timeZone === undefined
      ? existing?.timeZone ?? "UTC"
      : validTimeZone(text(input.timeZone, 80));
  const enabled =
    input.enabled === undefined
      ? existing?.enabled ?? true
      : input.enabled !== false;
  const createdAt = existing?.createdAt ?? now;
  const draft: UserRoutineConfig = {
    id: existing?.id ?? `routine-${randomUUID()}`,
    name,
    description,
    prompt,
    schedule,
    time,
    timeZone,
    enabled,
    nextRunAt: existing?.nextRunAt ?? now,
    ...(existing?.lastRunAt ? { lastRunAt: existing.lastRunAt } : {}),
    ...(existing?.lastStatus ? { lastStatus: existing.lastStatus } : {}),
    ...(existing?.lastError ? { lastError: existing.lastError } : {}),
    ...(existing?.lastResult ? { lastResult: existing.lastResult } : {}),
    createdAt,
    updatedAt: now,
  };
  const next = nextRoutineRun(draft);
  return { ...draft, nextRunAt: next.toISOString() };
}

async function enqueueRoutineRun(routine: UserRoutineConfig, userId: string): Promise<void> {
  const runAt = new Date(routine.nextRunAt);
  await enqueueJob(
    "routine.run",
    { userId, routineId: routine.id, scheduledFor: routine.nextRunAt },
    { runAt, maxAttempts: 3 },
  );
}

export async function createUserRoutine(
  userId: string,
  input: RoutineInput,
): Promise<UserRoutineConfig> {
  const user = await storage.getUserById(userId);
  if (!user) throw new Error("User not found");
  const routines = readRoutines(user);
  if (routines.length >= MAX_ROUTINES) {
    throw new Error(`You can keep up to ${MAX_ROUTINES} routines.`);
  }
  const routine = routineFromInput(input);
  if (!routine.prompt.trim()) throw new Error("Describe what Rocko should do.");
  await persistRoutines(userId, [...routines, routine]);
  await enqueueRoutineRun(routine, userId);
  return routine;
}

export async function updateUserRoutine(
  userId: string,
  routineId: string,
  input: RoutineInput,
): Promise<UserRoutineConfig> {
  const user = await storage.getUserById(userId);
  if (!user) throw new Error("User not found");
  const routines = readRoutines(user);
  const index = routines.findIndex((routine) => routine.id === routineId);
  if (index < 0) throw new Error("Routine not found.");
  const current = routines[index];
  const changedSchedule =
    (input.schedule !== undefined && normalizeSchedule(input.schedule) !== current.schedule) ||
    (input.time !== undefined && normalizeTime(input.time) !== current.time) ||
    (input.timeZone !== undefined &&
      validTimeZone(text(input.timeZone, 80)) !== current.timeZone) ||
    (input.enabled !== undefined && (input.enabled !== false) !== current.enabled);
  const next = routineFromInput(input, current);
  const updated: UserRoutineConfig = changedSchedule
    ? next
    : { ...next, nextRunAt: current.nextRunAt };
  const updatedList = [...routines];
  updatedList[index] = updated;
  await persistRoutines(userId, updatedList);
  if (updated.enabled && (changedSchedule || !current.enabled)) {
    await enqueueRoutineRun(updated, userId);
  }
  return updated;
}

export async function deleteUserRoutine(userId: string, routineId: string): Promise<void> {
  const user = await storage.getUserById(userId);
  if (!user) throw new Error("User not found");
  const routines = readRoutines(user);
  const next = routines.filter((routine) => routine.id !== routineId);
  if (next.length === routines.length) throw new Error("Routine not found.");
  await persistRoutines(userId, next);
}

export async function queueRoutineRun(userId: string, routineId: string): Promise<void> {
  const routine = await getUserRoutine(userId, routineId);
  if (!routine) throw new Error("Routine not found.");
  await enqueueJob("routine.run", { userId, routineId, manual: true });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function sendRoutineEmail(
  user: User,
  routine: UserRoutineConfig,
  subject: string,
  text: string,
): Promise<void> {
  if (!user.email) return;
  const html = `<div style="font-family:Inter,system-ui,sans-serif;line-height:1.6;color:#0d0d0d">
    <p><strong>${escapeHtml(routine.name)}</strong></p>
    <p>${escapeHtml(text)}</p>
    <p style="color:#6f6f6f;font-size:12px">You can edit or pause this routine in Rocko → Routines.</p>
  </div>`;
  await sendSystemEmail(user.email, subject, text, html).catch((error) =>
    console.error(
      `[routines] email failed for ${routine.id}:`,
      error instanceof Error ? error.message : error,
    ),
  );
}

async function markRoutine(
  userId: string,
  routineId: string,
  patch: Partial<UserRoutineConfig>,
): Promise<void> {
  const user = await storage.getUserById(userId);
  if (!user) return;
  const routines = readRoutines(user);
  const index = routines.findIndex((routine) => routine.id === routineId);
  if (index < 0) return;
  routines[index] = {
    ...routines[index],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await persistRoutines(userId, routines);
}

async function executeRoutine(user: User, routine: UserRoutineConfig): Promise<void> {
  const now = new Date().toISOString();
  const required = detectRequiredComposioToolkits(routine.prompt);
  const connected = await composioConnectedToolkits(user.id).catch((): string[] => []);
  const missing = required.filter((toolkit) => !connected.includes(toolkit));

  if (missing.length > 0) {
    const names = missing.map((id) => composioToolkit(id)?.name ?? id);
    const message = `Rocko couldn't run “${routine.name}” because these apps aren't connected: ${names.join(
      ", ",
    )}. Connect them in Rocko → Connectors and the next scheduled run will go ahead.`;
    await markRoutine(user.id, routine.id, {
      lastRunAt: now,
      lastStatus: "missing-connections",
      lastError: `Not connected: ${names.join(", ")}`,
    });
    await sendRoutineEmail(user, routine, `Routine “${routine.name}” couldn't run`, message);
    return;
  }

  const connectorMcpServers: Awaited<ReturnType<typeof composioConnectorServer>>[] = [];
  if (connected.length > 0) {
    connectorMcpServers.push(await composioConnectorServer(user.id, connected));
  }
  const servers = connectorMcpServers.filter(
    (server): server is NonNullable<typeof server> => Boolean(server),
  );
  const mcpServers = enabledUserMcpServers(user);
  const connectorNames = connected
    .map((id) => composioToolkit(id)?.name ?? id)
    .slice(0, 20);

  const pipelineId = selectedPipelineId();
  const pipeline = getChatPipeline(pipelineId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RUN_TIMEOUT_MS);
  timer.unref?.();

  let streamed = "";
  let finalText = "";
  let errorText = "";
  const metrics = createPipelineMetrics(pipelineId);
  const context: PipelineContext = {
    signal: controller.signal,
    write: (event) => {
      const raw = event as unknown as {
        type: string;
        delta?: string;
        text?: string;
        message?: string;
        data?: { delta?: string; text?: string; message?: string };
      };
      if (raw.type === "content" && raw.delta) {
        streamed += raw.delta;
      } else if (raw.type === "final_delta" && raw.data?.delta) {
        streamed += raw.data.delta;
      } else if (raw.type === "replace" && raw.text) {
        finalText = raw.text;
      } else if (raw.type === "promote_commentary" && raw.text) {
        finalText = raw.text;
      } else if (raw.type === "final" && raw.data?.text) {
        finalText = raw.data.text;
      } else if (raw.type === "error") {
        const message = raw.data?.message ?? raw.message;
        if (message) errorText = message;
      }
    },
    abort: () => controller.abort(),
    log: (message) => console.info(`[routine ${routine.id}] ${message}`),
    recordBlock: () => {},
    isEvading: false,
    metrics,
  };

  try {
    await pipeline.run(
      {
        messages: [{ role: "user", content: routine.prompt }],
        clientKey: `routine:${routine.id}`,
        sandboxKey: user.id,
        ...(user.uiPreferences?.skills && user.uiPreferences.skills.length > 0
          ? {
              skillCapabilities: user.uiPreferences.skills,
              skills: user.uiPreferences.skills
                .filter((skill) => skill.enabled)
                .map((skill) => skill.name),
            }
          : {}),
        timeZone: routine.timeZone,
        unattended: true,
        ...(connectorNames.length > 0 ? { connectors: connectorNames } : {}),
        ...(mcpServers.length > 0 ? { mcpServers } : {}),
        ...(servers.length > 0 ? { connectorMcpServers: servers } : {}),
      },
      context,
    );
    const answer = (finalText || streamed).trim();
    if (!answer) {
      throw new Error(errorText || "Rocko returned an empty answer.");
    }
    await markRoutine(user.id, routine.id, {
      lastRunAt: now,
      lastStatus: "success",
      lastResult: answer.slice(0, RESULT_MAX),
      lastError: "",
    });
  } catch (error) {
    const message =
      errorText ||
      (error instanceof Error ? error.message : "The routine could not finish.");
    await markRoutine(user.id, routine.id, {
      lastRunAt: now,
      lastStatus: "failed",
      lastError: message.slice(0, 500),
    });
    await sendRoutineEmail(
      user,
      routine,
      `Routine “${routine.name}” failed`,
      `Rocko couldn't finish “${routine.name}”. ${message}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function handleRoutineJob(payload: Record<string, unknown>): Promise<void> {
  const userId = typeof payload.userId === "string" ? payload.userId : "";
  const routineId = typeof payload.routineId === "string" ? payload.routineId : "";
  const manual = payload.manual === true;
  if (!userId || !routineId) return;
  const user = await storage.getUserById(userId);
  if (!user) return;
  const routines = readRoutines(user);
  const routine = routines.find((entry) => entry.id === routineId);
  if (!routine || !routine.enabled) return;

  if (!manual) {
    const scheduledFor = typeof payload.scheduledFor === "string" ? payload.scheduledFor : "";
    if (scheduledFor !== routine.nextRunAt) return;
    const next = nextRoutineRun(routine);
    const advanced: UserRoutineConfig = {
      ...routine,
      nextRunAt: next.toISOString(),
      updatedAt: new Date().toISOString(),
    };
    routines[routines.findIndex((entry) => entry.id === routineId)] = advanced;
    await persistRoutines(userId, routines);
    await enqueueRoutineRun(advanced, userId);
  }

  await executeRoutine(user, routine);
}

let registered = false;

export function registerRoutineJobHandlers(): void {
  if (registered) return;
  registered = true;
  registerJobHandler("routine.run", handleRoutineJob);
}
