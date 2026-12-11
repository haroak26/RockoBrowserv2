/**
 * Provisions the free workspace-site hosting split in Cloudflare.
 *
 *   1. Renames the old `waitimo-tenant` Pages project to
 *      `waitimo-custom-domain` (or creates it when missing).
 *   2. Creates the `waitimo-site` Pages project that serves
 *      `<workspace>.askrocko.site`.
 *   3. Sets the tenant environment variables on both projects.
 *   4. Deploys the front-door Worker and its `*.askrocko.site/*` and
 *      `askrocko.site/*` routes.
 *   5. Creates the proxied wildcard and apex DNS records when missing.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
 *     npx tsx scripts/setup-workspace-site.ts           # dry run
 *   ... --apply                                         # make changes
 *
 * The token needs Pages:Edit, Workers Scripts:Edit, DNS:Edit and Zone:Read.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  sitePagesProject,
  tenantPagesProject,
  workspaceSiteCnameTarget,
  workspaceSiteDomain,
} from "../server/lib/cloudflare-domains";

const API_BASE = "https://api.cloudflare.com/client/v4";
const OLD_TENANT_PROJECT = "waitimo-tenant";
const WORKER_NAME = process.env.CLOUDFLARE_SITE_WORKER_NAME || "waitimo-site-proxy";
const DEFAULT_API_ORIGIN = "https://waitimo-api.onrender.com";
const DEFAULT_CANONICAL_ORIGIN = "https://askrocko.com";
const APPLY = process.argv.includes("--apply");

const token = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();

type Envelope<T> = {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T | null;
};

async function cf<T>(
  apiPath: string,
  init?: RequestInit,
): Promise<{ ok: true; result: T | null } | { ok: false; status: number; error: string }> {
  const res = await fetch(`${API_BASE}${apiPath}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body && !(init.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body?.success) {
    return {
      ok: false,
      status: res.status,
      error: body?.errors?.[0]?.message || `Cloudflare request failed (${res.status})`,
    };
  }
  return { ok: true, result: body.result };
}

async function listPagesProjects(): Promise<Set<string>> {
  const res = await cf<{ name: string }[]>(`/accounts/${accountId}/pages/projects`);
  if (!res.ok) throw new Error(res.error);
  return new Set((res.result ?? []).map((project) => project.name));
}

async function ensurePagesProject(
  name: string,
  known: Set<string>,
  renameFrom?: string,
): Promise<void> {
  if (known.has(name)) {
    console.log(`  ✓ ${name} already exists`);
    return;
  }
  if (renameFrom && known.has(renameFrom)) {
    console.log(`  → rename ${renameFrom} to ${name}`);
    if (APPLY) {
      const res = await cf(`/accounts/${accountId}/pages/projects/${renameFrom}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error(res.error);
    }
    known.delete(renameFrom);
    known.add(name);
    return;
  }
  console.log(`  → create ${name}`);
  if (APPLY) {
    const res = await cf(`/accounts/${accountId}/pages/projects`, {
      method: "POST",
      body: JSON.stringify({ name, production_branch: "main" }),
    });
    if (!res.ok) throw new Error(res.error);
  }
  known.add(name);
}

async function setTenantEnv(project: string): Promise<void> {
  const apiOrigin = (process.env.API_ORIGIN || DEFAULT_API_ORIGIN).trim().replace(/\/+$/, "");
  console.log(`  → ${project}: API_ORIGIN=${apiOrigin}, PAGES_ROLE=tenant`);
  if (!APPLY) return;
  const envVars = {
    API_ORIGIN: { type: "plain_text", value: apiOrigin },
    PAGES_ROLE: { type: "plain_text", value: "tenant" },
  };
  const res = await cf(`/accounts/${accountId}/pages/projects/${project}`, {
    method: "PATCH",
    body: JSON.stringify({
      deployment_configs: {
        production: { env_vars: envVars },
        preview: { env_vars: envVars },
      },
    }),
  });
  if (!res.ok) throw new Error(res.error);
}

async function findZoneId(domain: string): Promise<string | null> {
  const res = await cf<{ id: string }[]>(`/zones?name=${encodeURIComponent(domain)}&per_page=1`);
  if (!res.ok) throw new Error(res.error);
  return res.result?.[0]?.id ?? null;
}

async function ensureWildcardDns(zoneId: string, domain: string): Promise<void> {
  const name = `*.${domain}`;
  const list = await cf<{ id: string; proxied?: boolean }[]>(
    `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}&per_page=1`,
  );
  if (!list.ok) throw new Error(list.error);
  const existing = list.result?.[0];
  if (existing) {
    if (existing.proxied) {
      console.log(`  ✓ wildcard DNS ${name} already exists`);
      return;
    }
    console.log(`  → proxy wildcard DNS ${name}`);
    if (APPLY) {
      const res = await cf(`/zones/${zoneId}/dns_records/${existing.id}`, {
        method: "PATCH",
        body: JSON.stringify({ proxied: true }),
      });
      if (!res.ok) throw new Error(res.error);
    }
    return;
  }
  console.log(`  → create proxied AAAA ${name} → 100::`);
  if (!APPLY) return;
  const res = await cf(`/zones/${zoneId}/dns_records`, {
    method: "POST",
    body: JSON.stringify({
      type: "AAAA",
      name: "*",
      content: "100::",
      proxied: true,
      comment: "Rocko workspace sites",
    }),
  });
  if (!res.ok) throw new Error(res.error);
}

async function ensureApexDns(zoneId: string, domain: string): Promise<void> {
  const list = await cf<{ id: string; proxied?: boolean }[]>(
    `/zones/${zoneId}/dns_records?name=${encodeURIComponent(domain)}&per_page=1`,
  );
  if (!list.ok) throw new Error(list.error);
  const existing = list.result?.[0];
  if (existing) {
    if (existing.proxied) {
      console.log(`  ✓ apex DNS ${domain} is already proxied`);
    } else {
      console.log(
        `  ! apex DNS ${domain} exists but is not proxied; enable the proxy so the redirect can run`,
      );
    }
    return;
  }
  console.log(`  → create proxied AAAA ${domain} → 100::`);
  if (!APPLY) return;
  const res = await cf(`/zones/${zoneId}/dns_records`, {
    method: "POST",
    body: JSON.stringify({
      type: "AAAA",
      name: domain,
      content: "100::",
      proxied: true,
      comment: "Rocko site apex redirect",
    }),
  });
  if (!res.ok) throw new Error(res.error);
}

/**
 * Project mail leaves from `<workspace>@<domain>`. Without a DMARC record for
 * that domain, large inbox providers can file those otherwise-authenticated
 * messages as spam. `p=none` is the safe first step: it asks for reports but
 * does not reject anything.
 */
async function ensureDmarcRecord(zoneId: string, domain: string): Promise<void> {
  const name = `_dmarc.${domain}`;
  const list = await cf<{ id: string }[]>(
    `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}&per_page=1`,
  );
  if (!list.ok) throw new Error(list.error);
  if (list.result?.[0]) {
    console.log(`  ✓ DMARC ${name} already exists`);
    return;
  }
  const content =
    process.env.WAITIMO_DMARC ||
    "v=DMARC1; p=none; rua=mailto:dmarc@askrocko.com; fo=1; adkim=r; aspf=r";
  console.log(`  → create DMARC ${name}`);
  if (!APPLY) return;
  const res = await cf(`/zones/${zoneId}/dns_records`, {
    method: "POST",
    body: JSON.stringify({
      type: "TXT",
      name,
      content,
      ttl: 3600,
      proxied: false,
      comment: "Rocko project mail DMARC",
    }),
  });
  if (!res.ok) throw new Error(res.error);
}

async function deployWorker(): Promise<void> {
  const sourcePath = path.resolve(import.meta.dirname, "..", "workers", "site-proxy.js");
  const source = await readFile(sourcePath, "utf8");
  const origin = `https://${workspaceSiteCnameTarget()}`;
  const canonical = (process.env.CANONICAL_ORIGIN || DEFAULT_CANONICAL_ORIGIN)
    .trim()
    .replace(/\/+$/, "");
  console.log(`  → deploy Worker ${WORKER_NAME} (SITE_ORIGIN=${origin})`);
  if (!APPLY) return;

  const metadata = {
    main_module: "site-proxy.js",
    compatibility_date: "2026-01-01",
    bindings: [
      { type: "plain_text", name: "SITE_ORIGIN", text: origin },
      { type: "plain_text", name: "SITE_DOMAIN", text: workspaceSiteDomain() },
      { type: "plain_text", name: "CANONICAL_ORIGIN", text: canonical },
    ],
  };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append(
    "site-proxy.js",
    new Blob([source], { type: "application/javascript+module" }),
    "site-proxy.js",
  );
  const res = await cf(`/accounts/${accountId}/workers/scripts/${WORKER_NAME}`, {
    method: "PUT",
    body: form,
  });
  if (!res.ok) throw new Error(res.error);
}

async function ensureWorkerRoutes(zoneId: string, domain: string): Promise<void> {
  const list = await cf<{ pattern?: string }[]>(`/zones/${zoneId}/workers/routes`);
  if (!list.ok) throw new Error(list.error);
  const existing = new Set((list.result ?? []).map((route) => route.pattern));
  for (const pattern of [`*.${domain}/*`, `${domain}/*`]) {
    if (existing.has(pattern)) {
      console.log(`  ✓ Worker route ${pattern} already exists`);
      continue;
    }
    console.log(`  → route ${pattern} → ${WORKER_NAME}`);
    if (!APPLY) continue;
    const res = await cf(`/zones/${zoneId}/workers/routes`, {
      method: "POST",
      body: JSON.stringify({ pattern, script: WORKER_NAME }),
    });
    if (!res.ok) throw new Error(res.error);
  }
}

async function main(): Promise<void> {
  if (!token || !accountId) {
    throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set");
  }
  const tenantProject = tenantPagesProject();
  const siteProject = sitePagesProject();
  const domain = workspaceSiteDomain();

  console.log(`Cloudflare account: ${accountId}`);
  console.log(`Custom-domain project: ${tenantProject}`);
  console.log(`Workspace-site project: ${siteProject}`);
  console.log(`Workspace-site domain: ${domain}`);
  console.log(`Mode: ${APPLY ? "apply" : "dry run"}\n`);

  console.log("Pages projects");
  const projects = await listPagesProjects();
  await ensurePagesProject(tenantProject, projects, OLD_TENANT_PROJECT);
  await ensurePagesProject(siteProject, projects);
  await setTenantEnv(tenantProject);
  await setTenantEnv(siteProject);

  console.log("\nWildcard routing");
  const zoneId = await findZoneId(domain);
  if (!zoneId) {
    console.log(`  ! Zone ${domain} was not found. Add it to Cloudflare, then rerun this script.`);
    return;
  }
  console.log(`  ✓ zone ${domain} (${zoneId})`);
  await ensureWildcardDns(zoneId, domain);
  await ensureApexDns(zoneId, domain);
  await ensureDmarcRecord(zoneId, domain);
  await deployWorker();
  await ensureWorkerRoutes(zoneId, domain);

  console.log("\nNext steps");
  console.log("  1. Deploy both tenant projects: npm run build:tenant (Pages workflow does this).");
  console.log(`  2. Point DNS at ${workspaceSiteCnameTarget()} if you prefer a CNAME over the Worker.`);
  console.log(`  3. Visit https://<workspace-slug>.${domain}/ after the deployment finishes.`);
  if (!APPLY) console.log("\nRun again with --apply to make changes.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
