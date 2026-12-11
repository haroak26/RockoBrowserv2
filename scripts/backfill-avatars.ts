/**
 * Gives existing product users and community members the default DiceBear
 * "waves" avatar, replacing earlier generated avatars while leaving uploaded
 * pictures untouched.
 *
 *   npx tsx scripts/backfill-avatars.ts          # dry run
 *   npx tsx scripts/backfill-avatars.ts --apply  # write
 */

import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { subscriberAccounts, users } from "@shared/schema";
import { defaultAvatarUrl, isGeneratedAvatarUrl } from "@shared/avatar";
import { ensureMemberSchema } from "../server/lib/member/schema";

const APPLY = process.argv.includes("--apply");

type Target = { id: string; expected: string; current: string | null };

async function main(): Promise<void> {
  await ensureMemberSchema();
  const [userRows, memberRows] = await Promise.all([
    db
      .select({
        id: users.id,
        username: users.username,
        avatarUrl: users.avatarUrl,
      })
      .from(users),
    db
      .select({
        id: subscriberAccounts.id,
        email: subscriberAccounts.email,
        avatarUrl: subscriberAccounts.avatarUrl,
      })
      .from(subscriberAccounts),
  ]);

  const userTargets: Target[] = userRows
    .map((user) => ({
      id: user.id,
      expected: defaultAvatarUrl(user.username),
      current: user.avatarUrl,
    }))
    .filter((row) => !row.current || isGeneratedAvatarUrl(row.current));

  // Members have no username; their email is the stable unique seed.
  const memberTargets: Target[] = memberRows
    .map((member) => ({
      id: member.id,
      expected: defaultAvatarUrl(member.email),
      current: member.avatarUrl,
    }))
    .filter((row) => !row.current || isGeneratedAvatarUrl(row.current));

  const userChanges = userTargets.filter((row) => row.current !== row.expected);
  const memberChanges = memberTargets.filter((row) => row.current !== row.expected);

  console.log(`${userChanges.length} product user avatar(s) to update`);
  console.log(`${memberChanges.length} community member avatar(s) to update`);
  console.log(APPLY ? "Writing waves avatars…" : "Dry run — pass --apply to write.");

  if (!APPLY) return;

  for (const user of userChanges) {
    await db.update(users).set({ avatarUrl: user.expected }).where(eq(users.id, user.id));
  }
  for (const member of memberChanges) {
    await db
      .update(subscriberAccounts)
      .set({ avatarUrl: member.expected, updatedAt: new Date() })
      .where(eq(subscriberAccounts.id, member.id));
  }

  console.log(`Updated ${userChanges.length + memberChanges.length} account(s).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
