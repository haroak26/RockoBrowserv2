/**
 * Adds existing Rocko accounts to the weekly WaitBase newsletter segment.
 *
 * New accounts are synced automatically on signup. Run this once after the
 * account-linked newsletter ships so current Rocko members receive the
 * weekly edition too.
 *
 *   npx tsx scripts/sync-devbase-newsletter.ts          # dry run
 *   npx tsx scripts/sync-devbase-newsletter.ts --apply  # sync Resend
 */

import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { users } from "@shared/schema";
import { WAITIMO_ACCOUNT } from "@shared/accounts";
import {
  addToStackNewsletterAudience,
  isStackNewsletterAudienceConfigured,
} from "../server/resend";
import { ensureNewsletterAccountSchema } from "../server/lib/newsletter/account";

const APPLY = process.argv.includes("--apply");

async function main(): Promise<void> {
  await ensureNewsletterAccountSchema();
  const rows = await db
    .select({
      email: users.email,
      name: users.displayName,
    })
    .from(users)
    .where(eq(users.accountKind, WAITIMO_ACCOUNT));

  console.log(`${rows.length} Rocko account(s) to sync to the weekly WaitBase newsletter.`);
  if (!isStackNewsletterAudienceConfigured("weekly")) {
    console.log("RESEND weekly segment is not configured; nothing to sync.");
    return;
  }
  if (!APPLY) {
    console.log("Dry run — pass --apply to add these accounts to the weekly segment.");
    return;
  }

  let synced = 0;
  for (const row of rows) {
    const ok = await addToStackNewsletterAudience(row.email, {
      firstName: row.name,
      frequency: "weekly",
    });
    if (ok) synced += 1;
  }
  console.log(`Synced ${synced}/${rows.length} account(s).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
