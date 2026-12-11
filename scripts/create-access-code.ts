/**
 * Mint a one-time access code for the welcome screen.
 *
 *   npx tsx scripts/create-access-code.ts --name "Maya" [--email maya@example.com] [--note "Beta 1"]
 *
 * The code is printed once; hand it to the person. Redeeming it creates (or
 * links) their account and signs them in.
 */

import { db } from "../server/db";
import {
  ensureAccessCodeSchema,
  generateAccessCode,
  normalizeAccessCode,
} from "../server/lib/access-codes";
import { accessCodes } from "@shared/schema";

function arg(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return null;
  return process.argv[index + 1]?.trim() || null;
}

async function main(): Promise<void> {
  const name = arg("name");
  if (!name) throw new Error('Set --name "Person Name".');
  const email = arg("email")?.toLowerCase() ?? null;
  const note = arg("note");

  await ensureAccessCodeSchema();
  const code = normalizeAccessCode(generateAccessCode());

  await db.insert(accessCodes).values({ code, name, email, note });
  const display = `${code.slice(0, 4)}-${code.slice(4)}`;
  console.log(`Access code for ${name}: ${display}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
