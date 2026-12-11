/**
 * Provision a fresh platform-admin credential.
 *
 *   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='...' DATABASE_URL=... \
 *     npx tsx scripts/set-admin-password.ts
 */

import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { platformAdmin } from "@shared/schema";
import { hashPassword } from "../server/password";
import { encrypt } from "../server/encryption";

async function main(): Promise<void> {
  const email = String(process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD ?? "");

  if (!email || !email.includes("@")) {
    throw new Error("Set ADMIN_EMAIL to a valid email address.");
  }
  if (password.length < 12) {
    throw new Error("Set ADMIN_PASSWORD to at least 12 characters.");
  }

  const passwordHash = await hashPassword(password);
  const passwordEnc = encrypt(password);

  const [existing] = await db
    .select({ id: platformAdmin.id })
    .from(platformAdmin)
    .where(eq(platformAdmin.id, 1))
    .limit(1);

  if (existing) {
    await db
      .update(platformAdmin)
      .set({
        email,
        passwordHash,
        passwordEnc,
        updatedAt: new Date(),
      })
      .where(eq(platformAdmin.id, 1));
  } else {
    await db.insert(platformAdmin).values({
      id: 1,
      email,
      passwordHash,
      passwordEnc,
      label: "owner",
    });
  }

  console.log(`Platform admin credential updated for ${email}.`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
