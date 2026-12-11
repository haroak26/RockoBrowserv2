import { eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { runtimeSchemaGuardsEnabled } from "../schema-version";
import {
  devbaseNewsletterSubscribers,
  users,
  type User,
} from "@shared/schema";
import { isRockoAccount } from "@shared/accounts";
import type { StackNewsletterFrequency } from "@shared/newsletter";
import {
  addToStackNewsletterAudience,
  findStackNewsletterFrequency,
  removeFromStackNewsletterAudience,
} from "../../resend";

let ensured: Promise<void> | undefined;

/** Idempotent runtime guard for account-linked WaitBase newsletter state. */
export function ensureNewsletterAccountSchema(): Promise<void> {
  if (!runtimeSchemaGuardsEnabled()) return Promise.resolve();
  ensured ??= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "devbase_newsletter_subscribers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "email" text NOT NULL UNIQUE,
        "name" text,
        "frequency" text NOT NULL DEFAULT 'weekly',
        "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "source" text NOT NULL DEFAULT 'public',
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS "devbase_newsletter_subscribers_user_idx"
      ON "devbase_newsletter_subscribers" ("user_id")
    `);

    // Existing accounts predate the preference. Rocko accounts are included
    // by default; WaitBase accounts start opted out unless they already
    // subscribed through the public form (linked below on signup).
    await db.execute(sql`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "devbase_newsletter_subscribed" boolean NOT NULL DEFAULT true
    `);
    await db.execute(sql`
      ALTER TABLE "users"
      ALTER COLUMN "devbase_newsletter_subscribed" SET DEFAULT false
    `);
    await db.execute(sql`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "devbase_newsletter_frequency" text NOT NULL DEFAULT 'weekly'
    `);
    await db.execute(sql`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'users'
            AND column_name = 'account_kind'
        ) THEN
          UPDATE "users"
          SET "devbase_newsletter_subscribed" = true,
              "devbase_newsletter_frequency" = 'weekly'
          WHERE "account_kind" = 'waitimo'
            AND ("devbase_newsletter_subscribed" = false OR "devbase_newsletter_frequency" <> 'weekly');
        END IF;
      END $$;
    `);
  })().catch((error) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}

export function normalizeNewsletterEmail(email: string): string {
  return email.trim().toLowerCase();
}

function safeFrequency(value: unknown): StackNewsletterFrequency {
  return value === "daily" ? "daily" : "weekly";
}

/** Mirrors an account preference into the Resend weekly/daily segments. */
export async function syncDevbaseNewsletterAudience(
  email: string,
  frequency: StackNewsletterFrequency,
  subscribed: boolean,
  firstName?: string | null,
): Promise<void> {
  try {
    if (subscribed) {
      await addToStackNewsletterAudience(email, { firstName, frequency });
    } else {
      await removeFromStackNewsletterAudience(email, frequency);
    }
  } catch (err) {
    console.warn("[newsletter/account] segment sync failed:", err);
  }
}

export type PublicNewsletterSignupResult = {
  frequency: StackNewsletterFrequency;
  linkedUserId: string | null;
};

/**
 * Persists a public newsletter signup and links it to an existing account.
 * Rocko accounts are always forced to the weekly edition.
 */
export async function recordPublicNewsletterSignup(input: {
  email: string;
  name?: string | null;
  frequency: StackNewsletterFrequency;
  source?: string;
}): Promise<PublicNewsletterSignupResult> {
  await ensureNewsletterAccountSchema();
  const email = normalizeNewsletterEmail(input.email);
  const name = input.name?.trim() || null;
  const requested = safeFrequency(input.frequency);
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const frequency: StackNewsletterFrequency = isRockoAccount(user) ? "weekly" : requested;

  await db
    .insert(devbaseNewsletterSubscribers)
    .values({
      email,
      name,
      frequency,
      userId: user?.id ?? null,
      source: input.source ?? "public",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: devbaseNewsletterSubscribers.email,
      set: {
        ...(name ? { name } : {}),
        frequency,
        ...(user ? { userId: user.id } : {}),
        updatedAt: new Date(),
      },
    });

  if (user) {
    await db
      .update(users)
      .set({
        devbaseNewsletterSubscribed: true,
        devbaseNewsletterFrequency: frequency,
      })
      .where(eq(users.id, user.id));
  }

  return { frequency, linkedUserId: user?.id ?? null };
}

/**
 * Called after a user is created. Links a prior public subscription by email
 * and applies the Rocko default (weekly, always on).
 */
export async function linkNewsletterAfterSignup(user: User): Promise<User> {
  await ensureNewsletterAccountSchema();
  const email = normalizeNewsletterEmail(user.email);
  const waitimo = isRockoAccount(user);
  const [subscriber] = await db
    .select()
    .from(devbaseNewsletterSubscribers)
    .where(eq(devbaseNewsletterSubscribers.email, email))
    .limit(1);

  const frequency: StackNewsletterFrequency = waitimo
    ? "weekly"
    : safeFrequency(subscriber?.frequency ?? user.devbaseNewsletterFrequency);
  const subscribed = waitimo || Boolean(subscriber);

  const [updated] = await db
    .update(users)
    .set({
      devbaseNewsletterSubscribed: subscribed,
      devbaseNewsletterFrequency: frequency,
    })
    .where(eq(users.id, user.id))
    .returning();

  if (subscriber) {
    await db
      .update(devbaseNewsletterSubscribers)
      .set({ userId: user.id, frequency, updatedAt: new Date() })
      .where(eq(devbaseNewsletterSubscribers.id, subscriber.id));
  }

  if (subscribed) {
    if (waitimo && subscriber && subscriber.frequency !== "weekly") {
      void removeFromStackNewsletterAudience(email, subscriber.frequency);
    }
    void syncDevbaseNewsletterAudience(
      email,
      frequency,
      true,
      updated?.displayName ?? user.displayName,
    );
  } else if (!waitimo) {
    // Older newsletter subscribers only exist in Resend. Link them on the
    // first WaitBase signup without delaying account creation.
    void findStackNewsletterFrequency(email)
      .then(async (legacyFrequency) => {
        if (!legacyFrequency) return;
        await db
          .insert(devbaseNewsletterSubscribers)
          .values({
            email,
            frequency: legacyFrequency,
            userId: user.id,
            source: "resend-backfill",
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: devbaseNewsletterSubscribers.email,
            set: { userId: user.id, frequency: legacyFrequency, updatedAt: new Date() },
          });
        await db
          .update(users)
          .set({
            devbaseNewsletterSubscribed: true,
            devbaseNewsletterFrequency: legacyFrequency,
          })
          .where(eq(users.id, user.id));
        void syncDevbaseNewsletterAudience(
          email,
          legacyFrequency,
          true,
          user.displayName,
        );
      })
      .catch((err) => console.warn("[newsletter/account] resend link failed:", err));
  }

  return updated ?? user;
}

/** Upgrading to Rocko turns on the weekly newsletter permanently. */
export async function activateRockoNewsletter(user: User): Promise<void> {
  await ensureNewsletterAccountSchema();
  const email = normalizeNewsletterEmail(user.email);
  await db
    .update(users)
    .set({
      devbaseNewsletterSubscribed: true,
      devbaseNewsletterFrequency: "weekly",
    })
    .where(eq(users.id, user.id));
  await db
    .update(devbaseNewsletterSubscribers)
    .set({ userId: user.id, frequency: "weekly", updatedAt: new Date() })
    .where(eq(devbaseNewsletterSubscribers.email, email));
  if (safeFrequency(user.devbaseNewsletterFrequency) !== "weekly") {
    void removeFromStackNewsletterAudience(email, safeFrequency(user.devbaseNewsletterFrequency));
  }
  void syncDevbaseNewsletterAudience(email, "weekly", true, user.displayName);
}

/** Removes newsletter data when an account is deleted. */
export async function removeDevbaseNewsletterForDeletedAccount(email: string): Promise<void> {
  await ensureNewsletterAccountSchema();
  const normalized = normalizeNewsletterEmail(email);
  await db
    .delete(devbaseNewsletterSubscribers)
    .where(eq(devbaseNewsletterSubscribers.email, normalized));
  void removeFromStackNewsletterAudience(normalized);
}

/**
 * Account settings toggle. Every account kind can turn the weekly newsletter
 * off.
 */
export async function updateDevbaseNewsletterPreference(
  user: User,
  subscribed: boolean,
): Promise<{ subscribed: boolean; frequency: StackNewsletterFrequency }> {
  await ensureNewsletterAccountSchema();
  const next = subscribed;
  const frequency: StackNewsletterFrequency = safeFrequency(user.devbaseNewsletterFrequency);

  await db
    .update(users)
    .set({
      devbaseNewsletterSubscribed: next,
      devbaseNewsletterFrequency: frequency,
    })
    .where(eq(users.id, user.id));

  const email = normalizeNewsletterEmail(user.email);
  if (next) {
    await db
      .insert(devbaseNewsletterSubscribers)
      .values({
        email,
        name: user.displayName?.trim() || null,
        frequency,
        userId: user.id,
        source: "account",
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: devbaseNewsletterSubscribers.email,
        set: { userId: user.id, frequency, updatedAt: new Date() },
      });
  } else {
    await db
      .delete(devbaseNewsletterSubscribers)
      .where(eq(devbaseNewsletterSubscribers.email, email));
  }

  void syncDevbaseNewsletterAudience(
    email,
    frequency,
    next,
    user.displayName,
  );
  return { subscribed: next, frequency };
}
