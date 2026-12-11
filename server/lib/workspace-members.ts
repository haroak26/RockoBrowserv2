import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "../db";
import {
  communities,
  subscriberAccounts,
  waitlistSubscribers,
  waitlistEntries,
  waitlists,
  workspaceMembers,
  type SubscriberAccount,
  type WaitlistEntry,
  type WaitlistSubscriber,
  type WorkspaceMember,
  type WorkspaceMemberSource,
} from "@shared/schema";
import { applyBoardJoinRules } from "./boards/defaults";

/** Emails are compared and stored lower-cased and trimmed. */
export function normalizeWorkspaceEmail(email: string): string {
  return email.trim().toLowerCase();
}

export type UpsertWorkspaceMemberInput = {
  workspaceId: string;
  email: string;
  name?: string | null;
  avatarUrl?: string | null;
  source?: WorkspaceMemberSource;
  emailHealth?: WorkspaceMember["emailHealth"];
  firstSeenAt?: Date | null;
  lastSeenAt?: Date | null;
};

function isDirectSource(source: WorkspaceMemberSource | undefined): boolean {
  return source === "direct";
}

/**
 * Create or refresh the one member row for an email in a workspace. Never
 * overwrites a name or avatar the member already has, and never downgrades a
 * direct member back to a waitlist member.
 */
export async function upsertWorkspaceMember(
  input: UpsertWorkspaceMemberInput,
): Promise<WorkspaceMember | null> {
  try {
    const email = normalizeWorkspaceEmail(input.email);
    if (!email) return null;
    const now = new Date();

    const [existing] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, input.workspaceId),
          eq(workspaceMembers.email, email),
          isNull(workspaceMembers.deletedAt),
        ),
      )
      .limit(1);

    if (existing) {
      const patch: Partial<WorkspaceMember> = { updatedAt: now };
      if (!existing.name && input.name?.trim()) patch.name = input.name.trim();
      if (!existing.avatarUrl && input.avatarUrl) patch.avatarUrl = input.avatarUrl;
      if (isDirectSource(input.source) && existing.source !== "direct") patch.source = "direct";
      if (existing.emailHealth === "unknown" && input.emailHealth && input.emailHealth !== "unknown") {
        patch.emailHealth = input.emailHealth;
      }
      if (input.lastSeenAt && (!existing.lastSeenAt || input.lastSeenAt > existing.lastSeenAt)) {
        patch.lastSeenAt = input.lastSeenAt;
      }
      if (input.firstSeenAt && input.firstSeenAt < existing.firstSeenAt) {
        patch.firstSeenAt = input.firstSeenAt;
      }
      if (Object.keys(patch).length === 1) {
        // Only updatedAt changed; skip the write.
        return existing;
      }
      const [updated] = await db
        .update(workspaceMembers)
        .set(patch)
        .where(eq(workspaceMembers.id, existing.id))
        .returning();
      return updated ?? existing;
    }

    const [created] = await db
      .insert(workspaceMembers)
      .values({
        workspaceId: input.workspaceId,
        email,
        name: input.name?.trim() || null,
        avatarUrl: input.avatarUrl || null,
        source: input.source ?? "waitlist",
        emailHealth: input.emailHealth ?? "unknown",
        firstSeenAt: input.firstSeenAt ?? now,
        lastSeenAt: input.lastSeenAt ?? now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (created) return created;

    const [raced] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, input.workspaceId),
          eq(workspaceMembers.email, email),
          isNull(workspaceMembers.deletedAt),
        ),
      )
      .limit(1);
    return raced ?? null;
  } catch (error) {
    console.error("[workspace-members] upsert failed:", error);
    return null;
  }
}

function entryStatus(subscriber: WaitlistSubscriber): WaitlistEntry["status"] {
  if (subscriber.unsubscribedAt || subscriber.status === "unsubscribed") return "unsubscribed";
  if (subscriber.status === "confirmed") return "confirmed";
  return "pending";
}

async function resolveProjectId(waitlistId: string): Promise<string | null> {
  const [row] = await db
    .select({ projectId: waitlists.projectId })
    .from(waitlists)
    .where(eq(waitlists.id, waitlistId))
    .limit(1);
  return row?.projectId ?? null;
}

export type WaitlistMemberSyncResult = {
  member: WorkspaceMember;
  entry: WaitlistEntry;
} | null;

/**
 * Dual-write a waitlist subscriber into the workspace member + waitlist entry
 * tables. Idempotent: repeated calls update the same two rows. Best-effort so
 * a mirror failure never breaks signup, confirmation or unsubscribe.
 */
export async function syncWaitlistSubscriber(
  subscriber: WaitlistSubscriber,
  projectId?: string | null,
): Promise<WaitlistMemberSyncResult> {
  try {
    const workspaceId = projectId ?? (await resolveProjectId(subscriber.waitlistId));
    if (!workspaceId) return null;

    const member = await upsertWorkspaceMember({
      workspaceId,
      email: subscriber.email,
      name: subscriber.name,
      source: "waitlist",
      emailHealth: subscriber.emailHealth,
      firstSeenAt: subscriber.createdAt,
      lastSeenAt:
        subscriber.confirmedAt ?? subscriber.communityJoinedAt ?? subscriber.createdAt,
    });
    if (!member) return null;

    if (subscriber.status === "confirmed" && !subscriber.unsubscribedAt) {
      await applyBoardJoinRules({
        workspaceId,
        workspaceMemberId: member.id,
        source: "waitlist",
        waitlistId: subscriber.waitlistId,
      });
    }

    const now = new Date();
    const values = {
      waitlistId: subscriber.waitlistId,
      workspaceMemberId: member.id,
      status: entryStatus(subscriber),
      position: subscriber.position,
      referralCode: subscriber.referralCode,
      referredBy: subscriber.referredBy,
      source: subscriber.source,
      fields: subscriber.fields,
      confirmToken: subscriber.confirmToken,
      confirmTokenExpiresAt: subscriber.confirmTokenExpiresAt,
      unsubscribeToken: subscriber.unsubscribeToken,
      confirmedAt: subscriber.confirmedAt,
      unsubscribedAt: subscriber.unsubscribedAt,
      ipAddress: subscriber.ipAddress,
      legacyMemberId: subscriber.id,
      createdAt: subscriber.createdAt,
      updatedAt: now,
    };

    const [existing] = await db
      .select()
      .from(waitlistEntries)
      .where(
        or(
          eq(waitlistEntries.legacyMemberId, subscriber.id),
          and(
            eq(waitlistEntries.waitlistId, subscriber.waitlistId),
            eq(waitlistEntries.workspaceMemberId, member.id),
          ),
        ),
      )
      .limit(1);

    if (existing) {
      const [entry] = await db
        .update(waitlistEntries)
        .set(values)
        .where(eq(waitlistEntries.id, existing.id))
        .returning();
      return entry ? { member, entry } : null;
    }

    const [entry] = await db
      .insert(waitlistEntries)
      .values(values)
      .onConflictDoNothing()
      .returning();
    if (entry) return { member, entry };

    const [raced] = await db
      .select()
      .from(waitlistEntries)
      .where(eq(waitlistEntries.legacyMemberId, subscriber.id))
      .limit(1);
    return raced ? { member, entry: raced } : null;
  } catch (error) {
    console.error("[workspace-members] waitlist sync failed:", error);
    return null;
  }
}

/** Refresh one subscriber by id, including a missing entry row. */
export async function syncWaitlistSubscriberById(
  subscriberId: string,
): Promise<WaitlistMemberSyncResult> {
  try {
    const [subscriber] = await db
      .select()
      .from(waitlistSubscribers)
      .where(eq(waitlistSubscribers.id, subscriberId))
      .limit(1);
    if (!subscriber) return null;
    return syncWaitlistSubscriber(subscriber);
  } catch (error) {
    console.error("[workspace-members] subscriber sync failed:", error);
    return null;
  }
}

/**
 * Link a member login to the workspace member. Also creates the member for
 * direct signups that never joined a waitlist.
 */
export async function syncMemberAccount(
  accountId: string,
): Promise<{ member: WorkspaceMember; account: SubscriberAccount } | null> {
  try {
    const [row] = await db
      .select({
        account: subscriberAccounts,
        projectId: communities.projectId,
      })
      .from(subscriberAccounts)
      .leftJoin(communities, eq(communities.id, subscriberAccounts.communityId))
      .where(eq(subscriberAccounts.id, accountId))
      .limit(1);
    if (!row?.projectId) return null;

    const member = await upsertWorkspaceMember({
      workspaceId: row.projectId,
      email: row.account.email,
      name: row.account.name,
      avatarUrl: row.account.avatarUrl,
      source: row.account.directMember ? "direct" : "waitlist",
      firstSeenAt: row.account.createdAt,
      lastSeenAt: row.account.lastLoginAt ?? row.account.updatedAt,
    });
    if (!member) return null;

    await applyBoardJoinRules({
      workspaceId: row.projectId,
      workspaceMemberId: member.id,
      source: row.account.directMember ? "import" : "waitlist",
    });

    if (row.account.workspaceMemberId === member.id) {
      return { member, account: row.account };
    }
    const [account] = await db
      .update(subscriberAccounts)
      .set({ workspaceMemberId: member.id, updatedAt: new Date() })
      .where(eq(subscriberAccounts.id, row.account.id))
      .returning();
    return { member, account: account ?? row.account };
  } catch (error) {
    console.error("[workspace-members] account sync failed:", error);
    return null;
  }
}

/** Invites (including frozen Boards) still count as a member identity. */
export async function syncWorkspaceMemberForInvite(
  communityId: string,
  email: string,
  name?: string | null,
): Promise<WorkspaceMember | null> {
  try {
    const [row] = await db
      .select({ projectId: communities.projectId })
      .from(communities)
      .where(eq(communities.id, communityId))
      .limit(1);
    if (!row?.projectId) return null;
    return upsertWorkspaceMember({
      workspaceId: row.projectId,
      email,
      name,
      source: "import",
    });
  } catch (error) {
    console.error("[workspace-members] invite sync failed:", error);
    return null;
  }
}

/**
 * Workspaces whose legacy rows were already materialized in this process.
 * The per-workspace guard keeps the member list from paying the backfill cost
 * on every request while still healing rows the old dual-write never saw.
 */
const backfilledWorkspaces = new Set<string>();

/**
 * Copy waitlist subscribers and community logins into the 2.0 identity tables
 * for one workspace. Workspaces created before the foundation migration have
 * rows in `members`/`member_accounts` but none in `workspace_members`, which
 * made the Members page look empty even though Home and the milestone counted
 * them. Safe to run repeatedly: existing (including soft-deleted) emails are
 * left alone, and every insert is conflict-guarded.
 */
export async function ensureWorkspaceMembersBackfilled(workspaceId: string): Promise<void> {
  if (!workspaceId || backfilledWorkspaces.has(workspaceId)) return;
  try {
    await db.execute(sql`
      WITH source AS (
        SELECT
          w.project_id AS workspace_id,
          lower(btrim(m.email)) AS email,
          NULLIF(btrim(m.name), '') AS name,
          NULL::text AS avatar_url,
          'waitlist'::text AS source,
          1 AS name_priority,
          (m.confirmed_at IS NOT NULL) AS is_confirmed,
          m.created_at AS seen_at,
          COALESCE(m.confirmed_at, m.community_joined_at, m.created_at) AS last_seen_at
        FROM members m
        JOIN waitlists w ON w.id = m.waitlist_id
        WHERE w.project_id = ${workspaceId}
          AND m.email IS NOT NULL AND btrim(m.email) <> ''

        UNION ALL

        SELECT
          c.project_id,
          lower(btrim(a.email)),
          NULLIF(btrim(a.name), ''),
          NULLIF(a.avatar_url, ''),
          CASE WHEN a.direct_member THEN 'direct' ELSE 'waitlist' END,
          0,
          true,
          a.created_at,
          COALESCE(a.last_login_at, a.updated_at, a.created_at)
        FROM member_accounts a
        JOIN communities c ON c.id = a.community_id
        WHERE c.project_id = ${workspaceId}
          AND a.email IS NOT NULL AND btrim(a.email) <> ''
      ),
      grouped AS (
        SELECT
          workspace_id,
          email,
          (array_agg(name ORDER BY name_priority ASC, is_confirmed DESC, seen_at DESC)
            FILTER (WHERE name IS NOT NULL))[1] AS name,
          (array_agg(avatar_url ORDER BY last_seen_at DESC NULLS LAST)
            FILTER (WHERE avatar_url IS NOT NULL))[1] AS avatar_url,
          bool_or(source = 'direct') AS is_direct,
          min(seen_at) AS first_seen_at,
          max(last_seen_at) AS last_seen_at
        FROM source
        GROUP BY workspace_id, email
      )
      INSERT INTO workspace_members (
        workspace_id, email, name, avatar_url, source,
        first_seen_at, last_seen_at, created_at, updated_at
      )
      SELECT
        workspace_id,
        email,
        name,
        avatar_url,
        CASE WHEN is_direct THEN 'direct' ELSE 'waitlist' END,
        first_seen_at,
        last_seen_at,
        first_seen_at,
        now()
      FROM grouped g
      WHERE NOT EXISTS (
        SELECT 1 FROM workspace_members wm
        WHERE wm.workspace_id = g.workspace_id AND wm.email = g.email
      )
      ON CONFLICT DO NOTHING
    `);

    await db.execute(sql`
      WITH ranked AS (
        SELECT
          m.*,
          lower(btrim(m.email)) AS normalized_email,
          row_number() OVER (
            PARTITION BY m.waitlist_id, lower(btrim(m.email))
            ORDER BY (m.confirmed_at IS NOT NULL) DESC, m.created_at ASC, m.id ASC
          ) AS rn
        FROM members m
        JOIN waitlists w ON w.id = m.waitlist_id
        WHERE w.project_id = ${workspaceId}
          AND m.email IS NOT NULL AND btrim(m.email) <> ''
      ),
      winners AS (
        SELECT r.*, wm.id AS workspace_member_id
        FROM ranked r
        JOIN workspace_members wm
          ON wm.workspace_id = ${workspaceId}
         AND wm.email = r.normalized_email
         AND wm.deleted_at IS NULL
        WHERE r.rn = 1
      )
      INSERT INTO waitlist_entries (
        waitlist_id, workspace_member_id, status, position, referral_code,
        referred_by, source, fields, confirm_token, confirm_token_expires_at,
        unsubscribe_token, confirmed_at, unsubscribed_at, ip_address,
        legacy_member_id, created_at, updated_at
      )
      SELECT
        waitlist_id,
        workspace_member_id,
        CASE
          WHEN unsubscribed_at IS NOT NULL OR status = 'unsubscribed' THEN 'unsubscribed'
          WHEN status = 'confirmed' THEN 'confirmed'
          ELSE 'pending'
        END,
        position,
        referral_code,
        referred_by,
        source,
        fields,
        confirm_token,
        confirm_token_expires_at,
        unsubscribe_token,
        confirmed_at,
        unsubscribed_at,
        ip_address,
        id,
        created_at,
        created_at
      FROM winners
      ON CONFLICT DO NOTHING
    `);

    await db.execute(sql`
      WITH ranked AS (
        SELECT
          a.id AS account_id,
          wm.id AS workspace_member_id,
          row_number() OVER (
            PARTITION BY wm.id
            ORDER BY a.last_login_at DESC NULLS LAST, a.updated_at DESC
          ) AS rn
        FROM member_accounts a
        JOIN communities c ON c.id = a.community_id
        JOIN workspace_members wm
          ON wm.workspace_id = ${workspaceId}
         AND wm.email = lower(btrim(a.email))
         AND wm.deleted_at IS NULL
        WHERE c.project_id = ${workspaceId}
          AND a.workspace_member_id IS NULL
      )
      UPDATE member_accounts a
      SET workspace_member_id = ranked.workspace_member_id
      FROM ranked
      WHERE a.id = ranked.account_id AND ranked.rn = 1
    `);

    backfilledWorkspaces.add(workspaceId);
  } catch (error) {
    // A failed mirror must not take the member list down; the next request
    // retries because the workspace stays out of the completed set.
    console.error("[workspace-members] legacy backfill failed:", error);
  }
}

const TRUE_FLAGS = new Set(["1", "true", "yes", "all", "on"]);

/**
 * Read-switch flag for the staged rollout. Phase 1 dual-writes only; Phase 2
 * flips reads. `V2_WORKSPACE_ALLOWLIST` holds comma-separated workspace ids.
 */
export function isWorkspaceMemberReadEnabled(workspaceId?: string | null): boolean {
  if (TRUE_FLAGS.has(String(process.env.V2_MEMBERS_READS ?? "").trim().toLowerCase())) {
    return true;
  }
  if (!workspaceId) return false;
  return String(process.env.V2_WORKSPACE_ALLOWLIST ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(workspaceId);
}
