/**
 * Stamp the applied migration history into `drizzle.__drizzle_migrations`.
 *
 * This database was provisioned with `drizzle-kit push`, which never records
 * applied migrations. `db:migrate` therefore believes nothing has run and
 * replays from 0000 — creating tables that were dropped later and failing on
 * tables that already exist. This marks every entry in
 * `migrations/meta/_journal.json` as applied so `db:migrate` only applies
 * future files, then becomes a safe no-op.
 *
 *   DATABASE_URL=... npx tsx scripts/stamp-migrations.ts            # dry run
 *   DATABASE_URL=... npx tsx scripts/stamp-migrations.ts --apply
 *
 * Idempotent: entries already present (by `created_at`) are skipped, so it is
 * safe to run against every environment, including production.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { db } from "../server/db";

const APPLY = process.argv.includes("--apply");
const migrationsDir = fileURLToPath(new URL("../migrations", import.meta.url));

type JournalEntry = { tag: string; when: number };

const journal = JSON.parse(
  readFileSync(join(migrationsDir, "meta/_journal.json"), "utf8"),
) as { entries: JournalEntry[] };

async function main(): Promise<void> {
  await db.execute(sql`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )`,
  );

  const existing = await db.execute(
    sql`SELECT created_at FROM "drizzle"."__drizzle_migrations"`,
  );
  const applied = new Set(existing.rows.map((row) => Number(row.created_at)));

  let stamped = 0;
  for (const entry of journal.entries) {
    if (applied.has(entry.when)) continue;
    if (entry.tag === "0075_community_launch") {
      console.warn(
        "0075_community_launch contains a data backfill. Run its SQL with psql before stamping; " +
          "stamping alone leaves every live community marked as pre-launch.",
      );
    }
    const contents = readFileSync(join(migrationsDir, `${entry.tag}.sql`));
    const hash = createHash("sha256").update(contents).digest("hex");
    console.log(`${APPLY ? "stamping" : "would stamp"} ${entry.tag} (${entry.when})`);
    if (APPLY) {
      await db.execute(
        sql`INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES (${hash}, ${entry.when})`,
      );
    }
    stamped += 1;
  }

  if (stamped === 0) console.log("Migration history already up to date.");
  else if (APPLY) console.log(`\nStamped ${stamped} migration(s); db:migrate is now a no-op.`);
  else console.log(`\n${stamped} migration(s) would be stamped. Run again with --apply.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
