import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { runtimeSchemaGuardsEnabled } from "./schema-version";
import { projectMembers } from "@shared/schema";
import { storage } from "../storage";

/**
 * Idempotent runtime schema guard for the notifications table. `drizzle-kit
 * push`/`migrate` also create it (migrations/0059), but a drifted environment
 * that missed the migration would otherwise fail every feed read.
 */
let ensured: Promise<void> | undefined;

export function ensureNotificationsSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "notifications" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "type" text NOT NULL,
        "title" text NOT NULL,
        "body" text,
        "href" text,
        "read_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "notifications_user_created_idx" ON "notifications" ("user_id", "created_at" DESC)`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "notifications_user_unread_idx" ON "notifications" ("user_id", "read_at")`,
    );
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}

export type ProjectNotificationEvent = {
  /** Drives the feed icon: subscriber | member | billing | … */
  type: string;
  title: string;
  body?: string;
  /** Deep link into the app, e.g. /workspaces/members. */
  href?: string;
};

/**
 * Fans an in-app notification out to every active owner/admin of a workspace.
 * Callers fire and forget: a failed insert must never break the action that
 * triggered it, and projects without teammates simply produce nothing.
 */
export async function notifyProjectStakeholders(
  projectId: string,
  event: ProjectNotificationEvent,
  options?: { excludeUserId?: string },
): Promise<void> {
  try {
    const members = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, projectId));
    const recipients = new Set<string>();
    for (const member of members) {
      if (!member.userId) continue;
      if (member.status !== "active") continue;
      if (!["owner", "admin"].includes(member.role)) continue;
      if (member.userId === options?.excludeUserId) continue;
      recipients.add(member.userId);
    }
    if (recipients.size === 0) return;
    await storage.createNotifications(
      [...recipients].map((userId) => ({
        userId,
        type: event.type,
        title: event.title,
        body: event.body ?? null,
        href: event.href ?? null,
      })),
    );
  } catch (error) {
    console.error("[notifications] fan-out failed:", error);
  }
}
