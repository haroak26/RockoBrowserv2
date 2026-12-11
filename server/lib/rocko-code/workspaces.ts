import { and, count, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  codeWorkspaces,
  githubInstallations,
  type CodeWorkspaceRow,
  type GitHubInstallationRow,
} from "../../../shared/schema";
import type {
  CodeRunStatus,
  CodeWorkspace,
  CodeWorkspaceStatus,
  GitHubInstallationInfo,
} from "../../../shared/rocko-code/types";

export function toCodeWorkspace(row: CodeWorkspaceRow): CodeWorkspace {
  return {
    id: row.id,
    installationId: row.installationId,
    repoOwner: row.repoOwner,
    repoName: row.repoName,
    repoFullName: row.repoFullName,
    defaultBranch: row.defaultBranch,
    branch: row.branch,
    status: row.status as CodeWorkspaceStatus,
    statusDetail: row.statusDetail,
    lastError: row.lastError,
    activeSessionId: row.activeSessionId,
    sandboxId: row.sandboxId,
    previewUrl: row.previewUrl,
    previewPort: row.previewPort,
    runStatus: (row.runStatus as CodeRunStatus) ?? "stopped",
    runCommand: row.runCommand,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastOpenedAt: row.lastOpenedAt?.toISOString() ?? null,
  };
}

export function toInstallation(row: GitHubInstallationRow): GitHubInstallationInfo {
  return {
    installationId: row.installationId,
    accountLogin: row.accountLogin,
    accountType: row.accountType,
    avatarUrl: row.avatarUrl,
  };
}

export async function listCodeWorkspaces(userId: string): Promise<CodeWorkspace[]> {
  const rows = await db
    .select()
    .from(codeWorkspaces)
    .where(eq(codeWorkspaces.userId, userId))
    .orderBy(desc(codeWorkspaces.updatedAt))
    .limit(100);
  return rows.map(toCodeWorkspace);
}

export async function getCodeWorkspace(
  userId: string,
  workspaceId: string,
): Promise<CodeWorkspace | null> {
  const rows = await db
    .select()
    .from(codeWorkspaces)
    .where(
      and(eq(codeWorkspaces.userId, userId), eq(codeWorkspaces.id, workspaceId)),
    )
    .limit(1);
  return rows[0] ? toCodeWorkspace(rows[0]) : null;
}

export async function countCodeWorkspaces(userId: string): Promise<number> {
  const rows = await db
    .select({ value: count() })
    .from(codeWorkspaces)
    .where(eq(codeWorkspaces.userId, userId));
  return Number(rows[0]?.value ?? 0);
}

export async function createCodeWorkspace(input: {
  userId: string;
  installationId: string;
  repoOwner: string;
  repoName: string;
  repoFullName: string;
  defaultBranch: string;
  branch: string;
}): Promise<CodeWorkspace> {
  const rows = await db
    .insert(codeWorkspaces)
    .values({
      userId: input.userId,
      installationId: input.installationId,
      repoOwner: input.repoOwner,
      repoName: input.repoName,
      repoFullName: input.repoFullName,
      defaultBranch: input.defaultBranch,
      branch: input.branch,
      status: "creating",
      statusDetail: "Preparing workspace",
      lastOpenedAt: new Date(),
    })
    .returning();
  return toCodeWorkspace(rows[0]);
}

export async function updateCodeWorkspace(
  workspaceId: string,
  patch: {
    status?: CodeWorkspaceStatus;
    statusDetail?: string | null;
    lastError?: string | null;
    sandboxId?: string | null;
    activeSessionId?: string | null;
    branch?: string;
    defaultBranch?: string;
    lastOpenedAt?: Date;
    previewUrl?: string | null;
    previewPort?: number | null;
    runStatus?: CodeRunStatus;
    runCommand?: string | null;
  },
): Promise<CodeWorkspace | null> {
  const values: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.status !== undefined) values.status = patch.status;
  if (patch.statusDetail !== undefined) values.statusDetail = patch.statusDetail;
  if (patch.lastError !== undefined) values.lastError = patch.lastError;
  if (patch.sandboxId !== undefined) values.sandboxId = patch.sandboxId;
  if (patch.activeSessionId !== undefined) values.activeSessionId = patch.activeSessionId;
  if (patch.branch !== undefined) values.branch = patch.branch;
  if (patch.defaultBranch !== undefined) values.defaultBranch = patch.defaultBranch;
  if (patch.lastOpenedAt !== undefined) values.lastOpenedAt = patch.lastOpenedAt;
  if (patch.previewUrl !== undefined) values.previewUrl = patch.previewUrl;
  if (patch.previewPort !== undefined) values.previewPort = patch.previewPort;
  if (patch.runStatus !== undefined) values.runStatus = patch.runStatus;
  if (patch.runCommand !== undefined) values.runCommand = patch.runCommand;
  const rows = await db
    .update(codeWorkspaces)
    .set(values)
    .where(eq(codeWorkspaces.id, workspaceId))
    .returning();
  return rows[0] ? toCodeWorkspace(rows[0]) : null;
}

export async function touchCodeWorkspace(workspaceId: string): Promise<void> {
  await db
    .update(codeWorkspaces)
    .set({ lastOpenedAt: new Date(), updatedAt: new Date() })
    .where(eq(codeWorkspaces.id, workspaceId));
}

export async function deleteCodeWorkspace(
  userId: string,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db
    .delete(codeWorkspaces)
    .where(
      and(eq(codeWorkspaces.userId, userId), eq(codeWorkspaces.id, workspaceId)),
    )
    .returning({ id: codeWorkspaces.id });
  return rows.length > 0;
}

export async function listInstallations(
  userId: string,
): Promise<GitHubInstallationInfo[]> {
  const rows = await db
    .select()
    .from(githubInstallations)
    .where(eq(githubInstallations.userId, userId))
    .orderBy(desc(githubInstallations.updatedAt));
  return rows.map(toInstallation);
}

export async function findInstallation(
  userId: string,
  installationId: string,
): Promise<GitHubInstallationInfo | null> {
  const rows = await db
    .select()
    .from(githubInstallations)
    .where(
      and(
        eq(githubInstallations.userId, userId),
        eq(githubInstallations.installationId, installationId),
      ),
    )
    .limit(1);
  return rows[0] ? toInstallation(rows[0]) : null;
}

export async function upsertInstallation(
  userId: string,
  info: GitHubInstallationInfo,
): Promise<void> {
  await db
    .insert(githubInstallations)
    .values({
      userId,
      installationId: info.installationId,
      accountLogin: info.accountLogin,
      accountType: info.accountType,
      avatarUrl: info.avatarUrl,
    })
    .onConflictDoUpdate({
      target: [githubInstallations.userId, githubInstallations.installationId],
      set: {
        accountLogin: info.accountLogin,
        accountType: info.accountType,
        avatarUrl: info.avatarUrl,
        updatedAt: new Date(),
      },
    });
}

export async function deleteInstallation(
  userId: string,
  installationId: string,
): Promise<void> {
  await db
    .delete(githubInstallations)
    .where(
      and(
        eq(githubInstallations.userId, userId),
        eq(githubInstallations.installationId, installationId),
      ),
    );
}

export async function deleteAllInstallations(userId: string): Promise<void> {
  await db.delete(githubInstallations).where(eq(githubInstallations.userId, userId));
}

export async function markInterruptedWorkspaces(): Promise<void> {
  await db
    .update(codeWorkspaces)
    .set({
      status: "error",
      statusDetail: null,
      lastError: "The API restarted while this workspace was starting.",
      updatedAt: new Date(),
    })
    .where(
      sql`${codeWorkspaces.status} IN ('creating', 'cloning', 'starting')
        AND ${codeWorkspaces.updatedAt} < now() - interval '15 minutes'`,
    );
}
