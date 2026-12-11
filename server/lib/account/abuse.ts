import { eq, lte } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";
import { accountDeletionHolds, blockedSignupEmails } from "@shared/schema";
import {
  BLOCKED_SIGNUP_CODE,
  BLOCKED_SIGNUP_MESSAGE,
  deletionHoldExpiry,
} from "@shared/account-safety";

let ensured: Promise<void> | undefined;

/** Idempotent runtime guard for the deletion hold + permanent blocklist. */
export function ensureAbuseSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "account_deletion_holds" (
        "email" text PRIMARY KEY,
        "deleted_at" timestamp NOT NULL DEFAULT now(),
        "expires_at" timestamp NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS "account_deletion_holds_expires_idx"
      ON "account_deletion_holds" ("expires_at")
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "blocked_signup_emails" (
        "email" text PRIMARY KEY,
        "reason" text NOT NULL DEFAULT 'signup_within_deletion_hold',
        "created_at" timestamp NOT NULL DEFAULT now()
      )
    `);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}

export function normalizeAbuseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class SignupBlockedError extends Error {
  readonly code = BLOCKED_SIGNUP_CODE;
  readonly status = 403;

  constructor(message = BLOCKED_SIGNUP_MESSAGE) {
    super(message);
    this.name = "SignupBlockedError";
  }
}

export function isSignupBlockedError(error: unknown): error is SignupBlockedError {
  return (
    error instanceof SignupBlockedError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === BLOCKED_SIGNUP_CODE)
  );
}

/**
 * Stores the email-only tombstone. Existing holds restart the 14-day window.
 */
export async function recordAccountDeletionHold(email: string): Promise<void> {
  const normalized = normalizeAbuseEmail(email);
  if (!normalized) return;
  await ensureAbuseSchema();
  const now = new Date();
  await db
    .insert(accountDeletionHolds)
    .values({ email: normalized, deletedAt: now, expiresAt: deletionHoldExpiry(now) })
    .onConflictDoUpdate({
      target: accountDeletionHolds.email,
      set: { deletedAt: now, expiresAt: deletionHoldExpiry(now) },
    });
}

/** Deletes expired tombstones. The permanent blocklist is never touched. */
export async function purgeExpiredAccountDeletionHolds(now = new Date()): Promise<number> {
  await ensureAbuseSchema();
  const deleted = await db
    .delete(accountDeletionHolds)
    .where(lte(accountDeletionHolds.expiresAt, now))
    .returning({ email: accountDeletionHolds.email });
  return deleted.length;
}

/**
 * Enforces the deletion → re-signup rule.
 *
 * - A blocked email can never create another account.
 * - A signup inside the 14-day hold permanently blocks the email.
 * - An expired hold is removed and the signup proceeds.
 *
 * Throws `SignupBlockedError` with the user-facing message when blocked.
 */
export async function assertSignupEmailAllowed(email: string): Promise<void> {
  const normalized = normalizeAbuseEmail(email);
  if (!normalized) return;
  await ensureAbuseSchema();

  const blocked = await db.transaction(async (tx) => {
    const [existingBlock] = await tx
      .select({ email: blockedSignupEmails.email })
      .from(blockedSignupEmails)
      .where(eq(blockedSignupEmails.email, normalized))
      .limit(1);
    if (existingBlock) return true;

    const [hold] = await tx
      .select({
        email: accountDeletionHolds.email,
        expiresAt: accountDeletionHolds.expiresAt,
      })
      .from(accountDeletionHolds)
      .where(eq(accountDeletionHolds.email, normalized))
      .limit(1);
    if (!hold) return false;

    if (hold.expiresAt.getTime() > Date.now()) {
      await tx
        .insert(blockedSignupEmails)
        .values({
          email: normalized,
          reason: "signup_within_deletion_hold",
        })
        .onConflictDoNothing();
      await tx.delete(accountDeletionHolds).where(eq(accountDeletionHolds.email, normalized));
      return true;
    }

    await tx.delete(accountDeletionHolds).where(eq(accountDeletionHolds.email, normalized));
    return false;
  });

  if (blocked) throw new SignupBlockedError();
}
