import { randomBytes, randomInt } from "crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import { hashPassword } from "../password";
import { accessCodes, users, type User } from "@shared/schema";

/**
 * Code-first access: a one-time code is the product's front door. Redeeming a
 * code finds (or creates) the person's account, mints a normal session through
 * `establishSession`, and hands back the name the welcome screen greets them by.
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeAccessCode(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "").toUpperCase();
}

/** Readable, unambiguous code (no 0/O, 1/I) formatted as XXXX-XXXX. */
export function generateAccessCode(): string {
  let raw = "";
  for (let i = 0; i < 8; i += 1) {
    raw += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

let schemaReady: Promise<void> | null = null;

/** Idempotent table guard so a deploy that skipped migrations still works. */
export function ensureAccessCodeSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "access_codes" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          "code" text NOT NULL UNIQUE,
          "name" text NOT NULL,
          "email" text,
          "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
          "note" text,
          "redeemed_at" timestamp,
          "created_at" timestamp NOT NULL DEFAULT now()
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "access_codes_redeemed_idx"
          ON "access_codes" ("redeemed_at")
      `);
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

function usernameBase(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 18);
  return slug || "member";
}

async function findOrCreateUser(row: {
  id: string;
  code: string;
  name: string;
  email: string | null;
  userId: string | null;
}): Promise<User> {
  if (row.userId) {
    const [existing] = await db.select().from(users).where(eq(users.id, row.userId)).limit(1);
    if (existing) return existing;
  }

  if (row.email) {
    const [byEmail] = await db
      .select()
      .from(users)
      .where(eq(users.email, row.email.trim().toLowerCase()))
      .limit(1);
    if (byEmail) return byEmail;
  }

  const base = usernameBase(row.name);
  let username = base;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    if (!taken) break;
    username = `${base}${randomInt(10, 9999)}`;
  }

  const email =
    row.email?.trim().toLowerCase() ||
    `${username}-${randomBytes(4).toString("hex")}@access.local`;
  const password = await hashPassword(randomBytes(24).toString("hex"));

  const [created] = await db
    .insert(users)
    .values({
      publicId: `usr_${randomBytes(12).toString("hex")}`,
      username,
      email,
      password,
      displayName: row.name,
      emailVerified: true,
    })
    .returning();
  if (!created) throw new Error("Could not create the account for this code.");
  return created;
}

export async function redeemAccessCode(rawCode: string): Promise<{ user: User; name: string }> {
  await ensureAccessCodeSchema();
  const code = normalizeAccessCode(rawCode);
  if (code.length < 4) throw new Error("Enter the code from your invitation.");

  const [row] = await db
    .select()
    .from(accessCodes)
    .where(eq(accessCodes.code, code))
    .limit(1);
  if (!row) throw new Error("That code isn't valid.");
  if (row.redeemedAt) throw new Error("That code has already been used.");

  // Claim the code atomically so a double submit cannot mint two accounts.
  const [claimed] = await db
    .update(accessCodes)
    .set({ redeemedAt: new Date() })
    .where(and(eq(accessCodes.id, row.id), isNull(accessCodes.redeemedAt)))
    .returning();
  if (!claimed) throw new Error("That code has already been used.");

  const user = await findOrCreateUser({
    id: row.id,
    code,
    name: row.name,
    email: row.email,
    userId: row.userId,
  });

  await db
    .update(accessCodes)
    .set({ userId: user.id })
    .where(eq(accessCodes.id, row.id));

  return { user, name: row.name };
}
