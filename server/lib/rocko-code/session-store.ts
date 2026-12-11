import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db";
import { codeWorkspaceSessions } from "../../../shared/schema";
import type {
  CodeMessageInfo,
  CodePart,
  CodeSessionInfo,
} from "../../../shared/rocko-code/types";
import { exportSession, listSessions, waitForSessionIdle } from "./opencode";
import type { CodeRuntimeContext, CodeSessionSnapshot } from "./runtime/types";

export interface CodeSessionExport extends CodeSessionSnapshot {
  info: Record<string, unknown>;
  messages: { info: CodeMessageInfo; parts: CodePart[] }[];
}

const syncing = new Map<string, Promise<void>>();

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function infoTime(info: Record<string, unknown>): { created: number; updated: number } {
  const time = info.time as { created?: unknown; updated?: unknown } | undefined;
  const now = Date.now();
  return {
    created: asNumber(time?.created) ?? now,
    updated: asNumber(time?.updated) ?? asNumber(time?.created) ?? now,
  };
}

function sessionInfoFromRow(
  row: typeof codeWorkspaceSessions.$inferSelect,
): CodeSessionInfo {
  const info = row.data.info as Record<string, unknown> | undefined;
  const time = infoTime(info ?? {});
  return {
    id: row.id,
    title: row.title,
    directory: typeof info?.directory === "string" ? info.directory : undefined,
    createdAt: row.createdAt.getTime() || time.created,
    updatedAt: row.updatedAt.getTime() || time.updated,
  };
}

export async function saveWorkspaceSession(
  workspaceId: string,
  snapshot: CodeSessionExport,
): Promise<void> {
  const info = snapshot.info;
  const id = typeof info.id === "string" ? info.id : "";
  if (!id) throw new Error("Cannot save a session without an id.");
  const title =
    typeof info.title === "string" && info.title.trim()
      ? info.title.trim()
      : "Rocko Code session";
  const time = infoTime(info);
  const createdAt = new Date(time.created);
  const updatedAt = new Date(time.updated);
  await db
    .insert(codeWorkspaceSessions)
    .values({
      workspaceId,
      id,
      title,
      data: snapshot as unknown as Record<string, unknown>,
      createdAt,
      updatedAt,
      syncedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [codeWorkspaceSessions.workspaceId, codeWorkspaceSessions.id],
      set: {
        title,
        data: snapshot as unknown as Record<string, unknown>,
        createdAt,
        updatedAt,
        syncedAt: new Date(),
      },
    });
}

/** Snapshot one opencode session to Postgres. Concurrent callers share one run. */
export function syncWorkspaceSession(
  context: CodeRuntimeContext,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const key = `${workspaceId}:${sessionId}`;
  const pending = syncing.get(key);
  if (pending) return pending;
  const promise = (async () => {
    const snapshot = await exportSession(context, sessionId);
    await saveWorkspaceSession(workspaceId, snapshot);
  })().finally(() => {
    syncing.delete(key);
  });
  syncing.set(key, promise);
  return promise;
}

/** Save a session once opencode finishes its current turn. */
export function syncWorkspaceSessionSoon(
  context: CodeRuntimeContext,
  workspaceId: string,
  sessionId: string,
): void {
  void (async () => {
    try {
      await waitForSessionIdle(context, sessionId);
    } catch {
      return;
    }
    await syncWorkspaceSession(context, workspaceId, sessionId).catch((error) => {
      console.error("[rocko-code] session sync failed:", error);
    });
  })();
}

export async function listStoredWorkspaceSessions(
  workspaceId: string,
): Promise<CodeSessionInfo[]> {
  const rows = await db
    .select()
    .from(codeWorkspaceSessions)
    .where(eq(codeWorkspaceSessions.workspaceId, workspaceId))
    .orderBy(desc(codeWorkspaceSessions.updatedAt));
  return rows.map(sessionInfoFromRow);
}

export async function getStoredWorkspaceSession(
  workspaceId: string,
  sessionId: string,
): Promise<CodeSessionExport | null> {
  const rows = await db
    .select()
    .from(codeWorkspaceSessions)
    .where(
      and(
        eq(codeWorkspaceSessions.workspaceId, workspaceId),
        eq(codeWorkspaceSessions.id, sessionId),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return row.data as unknown as CodeSessionExport;
}

export async function importStoredWorkspaceSession(
  context: CodeRuntimeContext,
  workspaceId: string,
  sessionId: string,
): Promise<boolean> {
  if (!context.importSession) return false;
  const snapshot = await getStoredWorkspaceSession(workspaceId, sessionId);
  if (!snapshot) return false;
  await context.importSession(snapshot);
  return true;
}

/**
 * When a workspace gets a fresh sandbox, put its saved threads back into
 * opencode so the user can continue where they left off.
 */
export async function restoreWorkspaceSessions(
  context: CodeRuntimeContext,
  workspaceId: string,
): Promise<void> {
  if (!context.importSession) return;
  const stored = await listStoredWorkspaceSessions(workspaceId);
  if (stored.length === 0) return;
  const live = await listSessions(context).catch(() => []);
  const liveIds = new Set(live.map((session) => session.id));
  for (const session of stored) {
    if (liveIds.has(session.id)) continue;
    try {
      await importStoredWorkspaceSession(context, workspaceId, session.id);
    } catch (error) {
      console.error(
        `[rocko-code] could not restore session ${session.id}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
}
