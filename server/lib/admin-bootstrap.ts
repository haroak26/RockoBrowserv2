import { eq } from "drizzle-orm";
import { platformAdmin } from "@shared/schema";
import { db } from "../db";
import { encrypt } from "../encryption";
import { comparePasswords, hashPassword } from "../password";

export type AdminBootstrapResult =
  | "skipped"
  | "invalid"
  | "unchanged"
  | "created"
  | "updated"
  | "email-mismatch";

/**
 * Keep the singleton platform admin in sync with ADMIN_EMAIL/ADMIN_PASSWORD so
 * the env vars are the deployment source of truth. A provisioned admin with a
 * different email is never overwritten implicitly (run `npm run admin:password`
 * to rotate intentionally). The email sign-in code still gates every login.
 */
export async function ensurePlatformAdminFromEnv(): Promise<AdminBootstrapResult> {
  const email = String(process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD ?? "");
  if (!email && !password) return "skipped";
  if (!email.includes("@") || password.length < 12) return "invalid";

  const [existing] = await db
    .select()
    .from(platformAdmin)
    .where(eq(platformAdmin.id, 1))
    .limit(1);

  if (existing?.email && existing.email.toLowerCase().trim() !== email) {
    return "email-mismatch";
  }
  if (
    existing?.email &&
    (await comparePasswords(password, existing.passwordHash))
  ) {
    return "unchanged";
  }

  const passwordHash = await hashPassword(password);
  let passwordEnc: string | null = null;
  try {
    passwordEnc = encrypt(password);
  } catch {
    // ENCRYPTION_KEY is optional for sign-in; the hash is what verifies.
  }

  if (existing) {
    await db
      .update(platformAdmin)
      .set({ email, passwordHash, passwordEnc, updatedAt: new Date() })
      .where(eq(platformAdmin.id, 1));
    return "updated";
  }

  await db.insert(platformAdmin).values({
    id: 1,
    email,
    passwordHash,
    passwordEnc,
    label: "owner",
  });
  return "created";
}
