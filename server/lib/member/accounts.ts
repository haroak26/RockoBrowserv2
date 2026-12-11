import { randomBytes, randomInt } from "crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  communities,
  projects,
  subscriberAccounts,
  waitlistSubscribers,
  waitlists,
  type SubscriberAccount,
} from "@shared/schema";
import type {
  MemberAccessStage,
  MemberAccount,
  MemberCommunity,
  MemberMembership,
} from "@shared/member";
import { normalizeCommunityConfig } from "@shared/community";
import { defaultAvatarUrl } from "@shared/avatar";
import { hashPassword } from "../../password";
import { ensureMemberSchema } from "./schema";
import { syncMemberAccount } from "../workspace-members";
import { ensureCommunitySchema } from "../community/schema";

/** 30 minutes — magic links are single-use and short-lived. */
export const MAGIC_LINK_TTL_MS = 30 * 60 * 1000;
export const MAGIC_LINK_TTL_MINUTES = MAGIC_LINK_TTL_MS / 60_000;

/** One hour for the forgot-password link, mirroring the product-user flow. */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MINUTES = PASSWORD_RESET_TTL_MS / 60_000;

// No 0/O/1/l/I — these are read from an email and typed by hand.
const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

export function normalizeMemberEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Readable, high-entropy temporary password (default 12 chars). */
export function generateMemberPassword(length = 12): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  }
  return out;
}

export function generateMagicToken(): string {
  return randomBytes(24).toString("hex");
}

/**
 * Creates the community's member account for this email if it does not exist
 * yet. Returns the generated password only on creation so callers can email it
 * once. Accounts in other communities are never touched.
 */
export async function ensureMemberAccount(
  communityId: string,
  rawEmail: string,
  name?: string | null,
): Promise<{ account: SubscriberAccount; created: boolean; password?: string }> {
  await ensureMemberSchema();
  const email = normalizeMemberEmail(rawEmail);

  const [existing] = await db
    .select()
    .from(subscriberAccounts)
    .where(and(eq(subscriberAccounts.communityId, communityId), eq(subscriberAccounts.email, email)))
    .limit(1);
  if (existing) {
    // A later waitlist signup can fill in a missing display name without
    // overwriting a name the member chose for themselves.
    if (!existing.name && name?.trim()) {
      const [named] = await db
        .update(subscriberAccounts)
        .set({ name: name.trim(), updatedAt: new Date() })
        .where(eq(subscriberAccounts.id, existing.id))
        .returning();
      if (!named?.workspaceMemberId) await syncMemberAccount(existing.id);
      return { account: named ?? existing, created: false };
    }
    if (!existing.workspaceMemberId) await syncMemberAccount(existing.id);
    return { account: existing, created: false };
  }

  const password = generateMemberPassword();
  const hashed = await hashPassword(password);
  const [created] = await db
    .insert(subscriberAccounts)
    .values({
      communityId,
      email,
      name: name?.trim() || null,
      avatarUrl: defaultAvatarUrl(email),
      password: hashed,
      // The generated password is temporary — the first sign-in must replace it.
      mustChangePassword: true,
    })
    .onConflictDoNothing()
    .returning();
  if (!created) {
    const [raced] = await db
      .select()
      .from(subscriberAccounts)
      .where(and(eq(subscriberAccounts.communityId, communityId), eq(subscriberAccounts.email, email)))
      .limit(1);
    if (!raced) throw new Error("Failed to create member account");
    if (!raced.workspaceMemberId) await syncMemberAccount(raced.id);
    return { account: raced, created: false };
  }
  await syncMemberAccount(created.id);
  return { account: created, created: true, password };
}

/**
 * Creates the member login for a verified waitlist member without handing out
 * a temporary password. The account is passwordless: magic links are the
 * primary sign-in, and a password can be added later through reset.
 */
export async function ensurePasswordlessMemberAccount(
  communityId: string,
  rawEmail: string,
  name?: string | null,
): Promise<SubscriberAccount> {
  const { account, created } = await ensureMemberAccount(communityId, rawEmail, name);
  if (!created || !account.mustChangePassword) return account;
  const [updated] = await db
    .update(subscriberAccounts)
    .set({ mustChangePassword: false, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, account.id))
    .returning();
  return updated ?? account;
}

/**
 * Creates or promotes a member login for a launched community. These members
 * join from the auth page rather than a waitlist, so they are approved as soon
 * as they prove control of their email with a magic link.
 */
export async function ensureDirectMemberAccount(
  communityId: string,
  rawEmail: string,
  name?: string | null,
): Promise<SubscriberAccount> {
  const account = await ensurePasswordlessMemberAccount(communityId, rawEmail, name);
  if (account.directMember) return account;
  const [updated] = await db
    .update(subscriberAccounts)
    .set({ directMember: true, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, account.id))
    .returning();
  await syncMemberAccount(account.id);
  return updated ?? account;
}

/** Clears direct access when a self-signed-up member leaves the community. */
export async function clearDirectMember(accountId: string): Promise<void> {
  await db
    .update(subscriberAccounts)
    .set({ directMember: false, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, accountId));
}

/**
 * Removes someone from a community after they unsubscribe from a waitlist.
 * Their waitlist signup stays as the unsubscribe record, but the community
 * login and any approval on linked waitlists are removed.
 */
export async function removeCommunityMember(
  communityId: string,
  rawEmail: string,
): Promise<void> {
  await ensureMemberSchema();
  await ensureCommunitySchema();
  const email = normalizeMemberEmail(rawEmail);

  await db.transaction(async (tx) => {
    const linkedWaitlists = await tx
      .select({ id: waitlists.id })
      .from(waitlists)
      .where(eq(waitlists.communityId, communityId));
    if (linkedWaitlists.length > 0) {
      await tx
        .update(waitlistSubscribers)
        .set({
          communityStatus: "none",
          communityRejectionReason: null,
          communityReviewedAt: null,
          communityReviewedBy: null,
          communityJoinedAt: null,
        })
        .where(
          and(
            inArray(
              waitlistSubscribers.waitlistId,
              linkedWaitlists.map((row) => row.id),
            ),
            eq(sql`lower(${waitlistSubscribers.email})`, email),
          ),
        );
    }

    await tx
      .delete(subscriberAccounts)
      .where(
        and(
          eq(subscriberAccounts.communityId, communityId),
          eq(sql`lower(${subscriberAccounts.email})`, email),
        ),
      );
  });
}

/**
 * Any waitlist row for this address in the community, whatever its status.
 * Used to stop a waitlist applicant from bypassing review via direct signup.
 */
export async function hasWaitlistMembershipInCommunity(
  communityId: string,
  rawEmail: string,
): Promise<boolean> {
  await ensureMemberSchema();
  const email = normalizeMemberEmail(rawEmail);
  const [row] = await db
    .select({ id: waitlistSubscribers.id })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.communityId, communityId),
        eq(sql`lower(${waitlistSubscribers.email})`, email),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Rotates the magic token for an account and returns the fresh token. */
export async function issueMagicToken(account: SubscriberAccount): Promise<string> {
  const token = generateMagicToken();
  await db
    .update(subscriberAccounts)
    .set({ magicToken: token, magicTokenExpiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS), updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, account.id));
  return token;
}

/** Five minutes is enough for one browser redirect after Google returns. */
export const OAUTH_HANDOFF_TTL_MS = 5 * 60 * 1000;

export async function issueOauthHandoffToken(account: SubscriberAccount): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await db
    .update(subscriberAccounts)
    .set({
      oauthHandoffToken: token,
      oauthHandoffExpiresAt: new Date(Date.now() + OAUTH_HANDOFF_TTL_MS),
      updatedAt: new Date(),
    })
    .where(eq(subscriberAccounts.id, account.id));
  return token;
}

export async function findAccountByOauthHandoffToken(
  token: string,
): Promise<SubscriberAccount | null> {
  await ensureMemberSchema();
  const [account] = await db
    .select()
    .from(subscriberAccounts)
    .where(eq(subscriberAccounts.oauthHandoffToken, token))
    .limit(1);
  if (!account) return null;
  if (
    !account.oauthHandoffExpiresAt ||
    account.oauthHandoffExpiresAt.getTime() < Date.now()
  ) {
    return null;
  }
  return account;
}

export async function consumeOauthHandoffToken(account: SubscriberAccount): Promise<void> {
  await db
    .update(subscriberAccounts)
    .set({ oauthHandoffToken: null, oauthHandoffExpiresAt: null, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, account.id));
}

/**
 * Guarantees a member can sign in to this community: creates the account when
 * missing and, whenever the sign-in details were never delivered, rotates a
 * fresh temporary password and returns it so exactly one email can carry it.
 */
export async function ensureMemberCredentials(
  communityId: string,
  rawEmail: string,
  name?: string | null,
): Promise<{ account: SubscriberAccount; password?: string; pendingPasswordHash?: string }> {
  const { account, created, password: createdPassword } = await ensureMemberAccount(
    communityId,
    rawEmail,
    name,
  );
  if (created && createdPassword) return { account, password: createdPassword };
  if (account.credentialsSentAt || account.passwordChangedAt) return { account };

  const password = generateMemberPassword();
  return { account, password, pendingPasswordHash: await hashPassword(password) };
}

/**
 * Marks the credential mail as delivered (set with the send, not before) and
 * persists a pending rotated password in the same write.
 */
export async function markCredentialsSent(
  accountId: string,
  pendingPasswordHash?: string,
): Promise<void> {
  await db
    .update(subscriberAccounts)
    .set({
      ...(pendingPasswordHash
        ? { password: pendingPasswordHash, mustChangePassword: true, passwordChangedAt: null }
        : {}),
      credentialsSentAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(subscriberAccounts.id, accountId));
}

/**
 * Stores a password the member chose themselves: clears the first-login flag,
 * consumes any reset token and bumps the session version so every other device
 * has to sign in again.
 */
export async function setMemberPassword(
  accountId: string,
  password: string,
): Promise<SubscriberAccount | null> {
  const [updated] = await db
    .update(subscriberAccounts)
    .set({
      password: await hashPassword(password),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      passwordResetToken: null,
      passwordResetExpiresAt: null,
      sessionVersion: sql`${subscriberAccounts.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(subscriberAccounts.id, accountId))
    .returning();
  return updated ?? null;
}

/** Issues a single-use forgot-password token for the account. */
export async function issuePasswordResetToken(account: SubscriberAccount): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await db
    .update(subscriberAccounts)
    .set({
      passwordResetToken: token,
      passwordResetExpiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      updatedAt: new Date(),
    })
    .where(eq(subscriberAccounts.id, account.id));
  return token;
}

/** Resolves a live forgot-password token to its account. */
export async function findAccountByPasswordResetToken(
  token: string,
): Promise<SubscriberAccount | null> {
  await ensureMemberSchema();
  const [account] = await db
    .select()
    .from(subscriberAccounts)
    .where(eq(subscriberAccounts.passwordResetToken, token))
    .limit(1);
  if (!account) return null;
  if (!account.passwordResetExpiresAt || account.passwordResetExpiresAt.getTime() < Date.now()) return null;
  return account;
}

/** Updates the member-facing display name on the community account. */
export async function updateMemberName(
  accountId: string,
  name: string | null,
): Promise<SubscriberAccount | null> {
  const [updated] = await db
    .update(subscriberAccounts)
    .set({ name: name?.trim() || null, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, accountId))
    .returning();
  return updated ?? null;
}

/** Updates the member's profile picture URL (null clears it). */
export async function updateMemberAvatar(
  accountId: string,
  avatarUrl: string | null,
): Promise<SubscriberAccount | null> {
  const [updated] = await db
    .update(subscriberAccounts)
    .set({ avatarUrl, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, accountId))
    .returning();
  return updated ?? null;
}

export async function getMemberAccountById(id: string): Promise<SubscriberAccount | null> {
  const [account] = await db
    .select()
    .from(subscriberAccounts)
    .where(eq(subscriberAccounts.id, id))
    .limit(1);
  return account ?? null;
}

/** The account for one email in one community, if it exists. */
export async function findMemberAccount(
  communityId: string,
  rawEmail: string,
): Promise<SubscriberAccount | null> {
  await ensureMemberSchema();
  const [account] = await db
    .select()
    .from(subscriberAccounts)
    .where(
      and(
        eq(subscriberAccounts.communityId, communityId),
        eq(subscriberAccounts.email, normalizeMemberEmail(rawEmail)),
      ),
    )
    .limit(1);
  return account ?? null;
}

export async function findAccountByMagicToken(token: string): Promise<SubscriberAccount | null> {
  await ensureMemberSchema();
  const [account] = await db
    .select()
    .from(subscriberAccounts)
    .where(eq(subscriberAccounts.magicToken, token))
    .limit(1);
  if (!account) return null;
  if (!account.magicTokenExpiresAt || account.magicTokenExpiresAt.getTime() < Date.now()) return null;
  return account;
}

export async function consumeMagicToken(account: SubscriberAccount): Promise<void> {
  await db
    .update(subscriberAccounts)
    .set({ magicToken: null, magicTokenExpiresAt: null, updatedAt: new Date() })
    .where(eq(subscriberAccounts.id, account.id));
}

export async function touchMemberLogin(accountId: string): Promise<void> {
  await db
    .update(subscriberAccounts)
    .set({ lastLoginAt: new Date() })
    .where(eq(subscriberAccounts.id, accountId));
}

/** True when this address confirmed a waitlist that feeds the community. */
export async function hasConfirmedMembershipInCommunity(
  communityId: string,
  rawEmail: string,
): Promise<boolean> {
  await ensureMemberSchema();
  const email = normalizeMemberEmail(rawEmail);
  const [row] = await db
    .select({ id: waitlistSubscribers.id })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.communityId, communityId),
        eq(sql`lower(${waitlistSubscribers.email})`, email),
        eq(waitlistSubscribers.status, "confirmed"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** True when this address is an approved, confirmed member of the community. */
export async function hasApprovedCommunityMembership(
  communityId: string,
  rawEmail: string,
): Promise<boolean> {
  await ensureMemberSchema();
  const email = normalizeMemberEmail(rawEmail);
  const [row] = await db
    .select({ id: waitlistSubscribers.id })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.communityId, communityId),
        eq(sql`lower(${waitlistSubscribers.email})`, email),
        eq(waitlistSubscribers.status, "confirmed"),
        eq(waitlistSubscribers.communityStatus, "approved"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Where a membership sits in the waitlist → application → access pipeline. */
function membershipStage(row: {
  subscriberStatus: string;
  communityStatus: string;
}): MemberAccessStage {
  if (row.subscriberStatus === "unsubscribed") return "left";
  if (row.communityStatus === "approved") return "member";
  if (row.communityStatus === "rejected") return "declined";
  if (row.communityStatus === "pending") return "applied";
  return "waitlist";
}

/**
 * The account's membership row in its own community. A member can appear on
 * several waitlists in the same project; the approved row wins so the board
 * reports access, with the newest signup as the fallback.
 */
export async function getMemberMembership(
  account: SubscriberAccount,
): Promise<MemberMembership | null> {
  if (!account.communityId) return null;
  const [row] = await db
    .select({
      subscriberId: waitlistSubscribers.id,
      waitlistId: waitlists.id,
      waitlistName: waitlists.name,
      waitlistSlug: waitlists.slug,
      subscriberStatus: waitlistSubscribers.status,
      position: waitlistSubscribers.position,
      referralCode: waitlistSubscribers.referralCode,
      confirmedAt: waitlistSubscribers.confirmedAt,
      communityStatus: waitlistSubscribers.communityStatus,
      communityReviewedAt: waitlistSubscribers.communityReviewedAt,
      communityRejectionReason: waitlistSubscribers.communityRejectionReason,
    })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.communityId, account.communityId),
        eq(sql`lower(${waitlistSubscribers.email})`, account.email),
      ),
    )
    .orderBy(
      sql`case when ${waitlistSubscribers.communityStatus} = 'approved' then 0 else 1 end`,
      desc(waitlistSubscribers.communityJoinedAt),
      desc(waitlistSubscribers.createdAt),
    )
    .limit(1);

  if (!row) return null;
  return {
    subscriberId: row.subscriberId,
    waitlistId: row.waitlistId,
    waitlistName: row.waitlistName,
    waitlistSlug: row.waitlistSlug,
    subscriberStatus: row.subscriberStatus,
    position: row.position,
    referralCode: row.referralCode,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
    communityStatus: row.communityStatus,
    communityReviewedAt: row.communityReviewedAt ? row.communityReviewedAt.toISOString() : null,
    communityRejectionReason: row.communityRejectionReason ?? null,
    stage: membershipStage(row),
  };
}

/**
 * True when this account's email has a confirmed, still-subscribed waitlist
 * signup on a waitlist linked to the community. This is the audience for a
 * public board while the workspace is still in Collect.
 */
export async function memberHasConfirmedWaitlistSignup(
  account: SubscriberAccount,
  communityId: string,
): Promise<boolean> {
  if (!account.communityId || account.communityId !== communityId) return false;
  await ensureMemberSchema();
  const [row] = await db
    .select({ id: waitlistSubscribers.id })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.communityId, communityId),
        eq(sql`lower(${waitlistSubscribers.email})`, account.email),
        eq(waitlistSubscribers.status, "confirmed"),
        isNull(waitlistSubscribers.unsubscribedAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** True when this account is a confirmed, approved member of its community. */
export async function memberCanViewCommunity(
  account: SubscriberAccount,
  communityId: string,
): Promise<boolean> {
  if (!account.communityId || account.communityId !== communityId) return false;
  // Launched-community signups are approved by the email proof itself; there is
  // no waitlist row to consult.
  if (account.directMember) return true;
  await ensureMemberSchema();
  const [row] = await db
    .select({ id: waitlistSubscribers.id })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.communityId, communityId),
        eq(sql`lower(${waitlistSubscribers.email})`, account.email),
        eq(waitlistSubscribers.status, "confirmed"),
        eq(waitlistSubscribers.communityStatus, "approved"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Public shape of a member account, shared by the API and client. */
export function memberAccountDto(account: SubscriberAccount): MemberAccount {
  return {
    id: account.id,
    email: account.email,
    name: account.name,
    avatarUrl: account.avatarUrl ?? null,
    createdAt: account.createdAt ? account.createdAt.toISOString() : null,
    mustChangePassword: account.mustChangePassword === true,
  };
}

/** Community brand data for the sign-in page and session payload. */
export function toMemberCommunity(
  row: {
    id: string;
    slug: string;
    name: string;
    config: unknown;
    workspaceSlug?: string | null;
    hideBranding?: boolean | null;
  },
  projectLogoUrl?: string | null,
): MemberCommunity {
  const config = normalizeCommunityConfig(row.config, row.name);
  return {
    id: row.id,
    name: config.name,
    workspaceSlug: row.workspaceSlug ?? "",
    slug: row.slug,
    logoUrl: projectLogoUrl ?? config.logoUrl ?? null,
    accent: config.accent,
    hideBranding: Boolean(row.hideBranding),
  };
}

/** Loads a community with the workspace logo the public board actually uses. */
export async function loadMemberCommunity(communityId: string): Promise<MemberCommunity | null> {
  await ensureCommunitySchema();
  const [row] = await db
    .select({
      id: communities.id,
      slug: communities.slug,
      name: communities.name,
      config: communities.config,
      workspaceSlug: projects.slug,
      logoUrl: projects.logoUrl,
      hideBranding: projects.hideBranding,
    })
    .from(communities)
    .leftJoin(projects, eq(projects.id, communities.projectId))
    .where(eq(communities.id, communityId))
    .limit(1);
  return row ? toMemberCommunity(row, row.logoUrl) : null;
}
