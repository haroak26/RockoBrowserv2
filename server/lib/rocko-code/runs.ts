import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import {
  codeWorkspaceRuns,
  type CodeWorkspaceRunRow,
} from "../../../shared/schema";
import type { CodeRun, CodeRunStatus } from "../../../shared/rocko-code/types";

/** Statuses that mean a run still owns the live dev server. */
const ACTIVE_RUN_STATUSES: CodeRunStatus[] = ["starting", "running"];

function runLogPath(runId: string): string {
  return `.rocko/logs/run-${runId}.log`;
}

export function toCodeRun(row: CodeWorkspaceRunRow): CodeRun {
  return {
    id: row.id,
    status: row.status as CodeRunStatus,
    startedAt: row.startedAt.toISOString(),
    readyAt: row.readyAt?.toISOString() ?? null,
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
  };
}

/**
 * Open a new run. Any run still marked active is closed first so the workspace
 * never holds two live runs (a killed sandbox can leave a stale `running` row).
 */
export async function createCodeRun(
  workspaceId: string,
): Promise<{ run: CodeRun; logPath: string }> {
  await finishActiveCodeRuns(workspaceId, "stopped");
  const id = randomUUID();
  const logPath = runLogPath(id);
  const rows = await db
    .insert(codeWorkspaceRuns)
    .values({
      id,
      workspaceId,
      status: "starting",
      logPath,
      startedAt: new Date(),
    })
    .returning();
  return { run: toCodeRun(rows[0]), logPath };
}

export async function markCodeRunRunning(runId: string): Promise<void> {
  await db
    .update(codeWorkspaceRuns)
    .set({ status: "running", readyAt: new Date(), updatedAt: new Date() })
    .where(eq(codeWorkspaceRuns.id, runId));
}

export async function finishCodeRun(
  runId: string,
  status: Extract<CodeRunStatus, "stopped" | "error">,
): Promise<void> {
  await db
    .update(codeWorkspaceRuns)
    .set({ status, stoppedAt: new Date(), updatedAt: new Date() })
    .where(eq(codeWorkspaceRuns.id, runId));
}

/** Close every run currently marked active for a workspace. */
export async function finishActiveCodeRuns(
  workspaceId: string,
  status: Extract<CodeRunStatus, "stopped" | "error"> = "stopped",
): Promise<number> {
  const rows = await db
    .update(codeWorkspaceRuns)
    .set({ status, stoppedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(codeWorkspaceRuns.workspaceId, workspaceId),
        inArray(codeWorkspaceRuns.status, ACTIVE_RUN_STATUSES),
      ),
    )
    .returning({ id: codeWorkspaceRuns.id });
  return rows.length;
}

/** Log path of the newest run, used to read the console without a wake. */
export async function getCodeRunLogPath(
  workspaceId: string,
): Promise<string | null> {
  const rows = await db
    .select({ logPath: codeWorkspaceRuns.logPath })
    .from(codeWorkspaceRuns)
    .where(eq(codeWorkspaceRuns.workspaceId, workspaceId))
    .orderBy(desc(codeWorkspaceRuns.startedAt))
    .limit(1);
  return rows[0]?.logPath ?? null;
}

export async function listCodeRuns(
  workspaceId: string,
  limit = 25,
): Promise<CodeRun[]> {
  const rows = await db
    .select()
    .from(codeWorkspaceRuns)
    .where(eq(codeWorkspaceRuns.workspaceId, workspaceId))
    .orderBy(desc(codeWorkspaceRuns.startedAt))
    .limit(Math.max(1, Math.min(limit, 100)));
  return rows.map(toCodeRun);
}

/**
 * Delete every completed run and return the sandbox log files that should be
 * removed. The active run (if any) is always kept, including its log file.
 */
export async function clearPastCodeRuns(workspaceId: string): Promise<{
  cleared: number;
  keepLogPath: string | null;
  removedLogPaths: string[];
}> {
  const rows = await db
    .select()
    .from(codeWorkspaceRuns)
    .where(eq(codeWorkspaceRuns.workspaceId, workspaceId));

  const activeIds = new Set(
    rows
      .filter((row) =>
        ACTIVE_RUN_STATUSES.includes(row.status as CodeRunStatus),
      )
      .map((row) => row.id),
  );
  const past = rows.filter((row) => !activeIds.has(row.id));
  if (past.length === 0) {
    return {
      cleared: 0,
      keepLogPath: rows.find((row) => activeIds.has(row.id))?.logPath ?? null,
      removedLogPaths: [],
    };
  }

  await db
    .delete(codeWorkspaceRuns)
    .where(
      and(
        eq(codeWorkspaceRuns.workspaceId, workspaceId),
        inArray(
          codeWorkspaceRuns.id,
          past.map((row) => row.id),
        ),
      ),
    );

  return {
    cleared: past.length,
    keepLogPath: rows.find((row) => activeIds.has(row.id))?.logPath ?? null,
    removedLogPaths: past
      .map((row) => row.logPath)
      .filter((value): value is string => Boolean(value)),
  };
}
