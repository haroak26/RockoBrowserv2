/**
 * One-off migration: move every connected customer domain from the app Pages
 * project ("waitimo") to the custom-domain Pages project so the
 * app bundle is no longer served on customer domains.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... DATABASE_URL=... \
 *     npx tsx scripts/migrate-custom-domains.ts          # dry run
 *   ... --apply                                            # execute
 *
 * Customers will need their CNAME pointed at the new target (printed below);
 * apex domains may need the TXT record Cloudflare asks for.
 */

import { desc, eq } from "drizzle-orm";
import { db } from "../server/db";
import { customDomains } from "@shared/schema";
import {
  addCustomDomain,
  appPagesProject,
  customDomainCnameTarget,
  customDomainsConfigured,
  removeCustomDomain,
  tenantPagesProject,
} from "../server/lib/cloudflare-domains";

const APPLY = process.argv.includes("--apply");

async function main(): Promise<void> {
  if (!customDomainsConfigured()) {
    throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set");
  }

  const rows = await db.select().from(customDomains).orderBy(desc(customDomains.createdAt));

  console.log(`App project:    ${appPagesProject()}`);
  console.log(`Tenant project: ${tenantPagesProject()}`);
  console.log(`CNAME target:   ${customDomainCnameTarget()}`);
  console.log(`${rows.length} connected domain(s)${APPLY ? "" : " (dry run)"}\n`);

  for (const row of rows) {
    console.log(`- ${row.hostname} (${row.status})`);

    if (!APPLY) {
      console.log(`    would remove from ${appPagesProject()} and add to ${tenantPagesProject()}`);
      continue;
    }

    try {
      await removeCustomDomain(row.hostname, appPagesProject());
      console.log(`    removed from ${appPagesProject()}`);
    } catch (err) {
      console.warn(`    app-project removal skipped: ${err instanceof Error ? err.message : err}`);
    }

    try {
      const provisioned = await addCustomDomain(row.hostname);
      await db
        .update(customDomains)
        .set({
          status: provisioned.status,
          cnameTarget: provisioned.cnameTarget,
          verificationName: provisioned.verificationName,
          verificationValue: provisioned.verificationValue,
          errorMessage: provisioned.errorMessage,
          lastCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(customDomains.id, row.id));

      console.log(`    added to ${tenantPagesProject()} (${provisioned.status})`);
      if (provisioned.verificationName && provisioned.verificationValue) {
        console.log(`    TXT ${provisioned.verificationName} = ${provisioned.verificationValue}`);
      }
      console.log(`    Customer DNS: CNAME ${row.hostname} -> ${customDomainCnameTarget()}`);
    } catch (err) {
      console.error(`    add failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  if (!APPLY) console.log("\nRun again with --apply to make changes.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
