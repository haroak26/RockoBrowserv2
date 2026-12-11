import { createHash } from "node:crypto";

type TunnelCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

type TunnelRun = (
  command: string,
  options?: { env?: Record<string, string>; timeoutMs?: number },
) => Promise<TunnelCommandResult>;

/** Starts a durable (non-exiting) process, unlike `run`. */
type TunnelStart = (
  command: string,
  options?: { env?: Record<string, string> },
) => Promise<void>;

interface CloudflareError {
  message?: string;
}

interface CloudflareResponse<T> {
  success?: boolean;
  errors?: CloudflareError[];
  result?: T;
}

interface TunnelRecord {
  id: string;
  name: string;
  status?: string;
  config_src?: string;
}

interface DnsRecord {
  id: string;
  name: string;
  type: string;
  content: string;
  proxied?: boolean;
}

const CODE_CONFIG_ROOT = "/workspace/.rocko-code";
const CLOUDFLARED_BIN = `${CODE_CONFIG_ROOT}/bin/cloudflared`;
const CLOUDFLARED_DOWNLOAD =
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64";
const API_BASE = "https://api.cloudflare.com/client/v4";

let zoneIdCache: string | null = null;

function env(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function apiToken(): string {
  return env(
    "ROCKO_CODE_PREVIEW_API_TOKEN",
    "ROCKO_PREVIEW_CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_API_TOKEN",
  );
}

function accountId(): string {
  return env(
    "ROCKO_CODE_PREVIEW_ACCOUNT_ID",
    "ROCKO_PREVIEW_CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_ACCOUNT_ID",
  );
}

function previewDomain(): string {
  return env("ROCKO_CODE_PREVIEW_DOMAIN", "ROCKO_PREVIEW_DOMAIN")
    .replace(/^\.+|\.+$/g, "")
    .toLowerCase();
}

export function cloudflarePreviewDomain(): string {
  return previewDomain();
}

/**
 * Preview tunnels are exposed through Cloudflare's edge so the public URL is
 * always a first-party rocko.live hostname, regardless of where the API or the
 * sandbox itself is running. They are independent from the Cloudflare Sandbox
 * provider: Daytona can still execute the app while Cloudflare serves it.
 */
export function isCloudflarePreviewTunnelConfigured(): boolean {
  return Boolean(apiToken() && accountId() && previewDomain());
}

export function previewTunnelHostname(
  workspaceId: string,
  port: number,
  prefix = "p",
): string {
  const domain = previewDomain();
  if (!domain) return "";
  const digest = createHash("sha256")
    .update(`${workspaceId}:${port}`)
    .digest("hex")
    .slice(0, 16);
  return `${prefix}-${digest}.${domain}`;
}

async function cloudflare<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = apiToken();
  if (!token) throw new Error("Cloudflare previews need an API token.");
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
  const payload = (await response.json().catch(() => ({}))) as CloudflareResponse<T>;
  if (!response.ok || payload.success === false) {
    const message =
      payload.errors
        ?.map((entry) => entry.message)
        .filter(Boolean)
        .join("; ") || `Cloudflare returned HTTP ${response.status}.`;
    throw new Error(`Cloudflare previews: ${message}`);
  }
  return payload.result as T;
}

async function resolveZoneId(): Promise<string> {
  const explicit = env(
    "ROCKO_CODE_PREVIEW_ZONE_ID",
    "ROCKO_PREVIEW_CLOUDFLARE_ZONE_ID",
    "CLOUDFLARE_ZONE_ID",
  );
  if (explicit) return explicit;
  if (zoneIdCache) return zoneIdCache;
  const domain = previewDomain();
  if (!domain) throw new Error("Cloudflare preview domain is not configured.");
  const id = await lookupZoneId(domain);
  zoneIdCache = id;
  return id;
}

async function lookupZoneId(domain: string): Promise<string> {
  const zones = await cloudflare<Array<{ id: string; name: string }>>(
    `/zones?name=${encodeURIComponent(domain)}`,
  );
  const zone = zones.find((entry) => entry.name === domain);
  if (!zone) {
    throw new Error(
      `Cloudflare previews: no zone found for ${domain}. Add ${domain} to this Cloudflare account, or set CLOUDFLARE_ZONE_ID.`,
    );
  }
  return zone.id;
}

async function ensureTunnelRecord(
  account: string,
  name: string,
  hostname: string,
  port: number,
): Promise<TunnelRecord> {
  const existing = await cloudflare<TunnelRecord[]>(
    `/accounts/${account}/cfd_tunnel?name=${encodeURIComponent(name)}&is_deleted=false`,
  );
  const tunnel =
    existing.find((entry) => entry.name === name) ??
    (await cloudflare<TunnelRecord>(`/accounts/${account}/cfd_tunnel`, {
      method: "POST",
      body: JSON.stringify({ name, config_src: "cloudflare" }),
    }));

  await cloudflare(
    `/accounts/${account}/cfd_tunnel/${tunnel.id}/configurations`,
    {
      method: "PUT",
      body: JSON.stringify({
        config: {
          ingress: [
            {
              hostname,
              service: `http://localhost:${port}`,
              originRequest: { httpHostHeader: "localhost" },
            },
            { service: "http_status:404" },
          ],
        },
      }),
    },
  );
  return tunnel;
}

async function ensureDnsRecord(
  zone: string,
  hostname: string,
  tunnelId: string,
): Promise<void> {
  const content = `${tunnelId}.cfargotunnel.com`;
  const records = await cloudflare<DnsRecord[]>(
    `/zones/${zone}/dns_records?name=${encodeURIComponent(hostname)}`,
  );
  const current = records.find((entry) => entry.name === hostname);
  const body = JSON.stringify({
    type: "CNAME",
    name: hostname,
    content,
    proxied: true,
    ttl: 1,
  });
  if (!current) {
    await cloudflare(`/zones/${zone}/dns_records`, { method: "POST", body });
    return;
  }
  if (current.type !== "CNAME" || current.content !== content || !current.proxied) {
    await cloudflare(`/zones/${zone}/dns_records/${current.id}`, {
      method: "PUT",
      body,
    });
  }
}

async function confirmDnsRecord(zone: string, hostname: string): Promise<void> {
  const records = await cloudflare<DnsRecord[]>(
    `/zones/${zone}/dns_records?name=${encodeURIComponent(hostname)}`,
  );
  if (!records.some((entry) => entry.name === hostname)) {
    throw new Error(
      `Cloudflare accepted the tunnel but no DNS record exists for ${hostname}. Check that ${hostname.split(".").slice(-2).join(".")} is an active Cloudflare zone.`,
    );
  }
}

async function ensureCloudflared(run: TunnelRun): Promise<void> {
  const probe = await run(
    `test -x ${shellQuote(CLOUDFLARED_BIN)} && ${shellQuote(
      CLOUDFLARED_BIN,
    )} --version`,
    { timeoutMs: 20_000 },
  ).catch(() => null);
  if (probe?.exitCode === 0) return;

  const install = await run(
    [
      `mkdir -p ${shellQuote(`${CODE_CONFIG_ROOT}/bin`)}`,
      `curl -fsSL --retry 3 --retry-delay 1 -o ${shellQuote(
        `${CLOUDFLARED_BIN}.tmp`,
      )} ${shellQuote(CLOUDFLARED_DOWNLOAD)}`,
      `chmod 755 ${shellQuote(`${CLOUDFLARED_BIN}.tmp`)}`,
      `mv -f ${shellQuote(`${CLOUDFLARED_BIN}.tmp`)} ${shellQuote(CLOUDFLARED_BIN)}`,
      `${shellQuote(CLOUDFLARED_BIN)} --version`,
    ].join("\n"),
    { timeoutMs: 3 * 60_000 },
  );
  if (install.exitCode !== 0) {
    throw new Error(
      install.stderr.trim() ||
        "The sandbox could not install cloudflared for rocko.live previews.",
    );
  }
}

function tunnelPaths(port: number): { pid: string; log: string } {
  return {
    pid: `${CODE_CONFIG_ROOT}/tunnel-${port}.pid`,
    log: `${CODE_CONFIG_ROOT}/tunnel-${port}.log`,
  };
}

async function startCloudflared(
  run: TunnelRun,
  port: number,
  token: string,
  start?: TunnelStart,
): Promise<void> {
  const paths = tunnelPaths(port);
  if (start) {
    // Durable session: providers like Daytona kill `nohup ... &` children when
    // the launching command exits, which silently takes the tunnel down.
    await run(
      `pkill -f 'cloudflared.*tunnel' >/dev/null 2>&1 || true`,
      { timeoutMs: 10_000 },
    ).catch(() => undefined);
    await start(`${CLOUDFLARED_BIN} tunnel --no-autoupdate run`, {
      env: { TUNNEL_TOKEN: token },
    });
    return;
  }
  const alive = await run(
    `test -f ${shellQuote(paths.pid)} && kill -0 "$(cat ${shellQuote(
      paths.pid,
    )})" 2>/dev/null`,
    { timeoutMs: 10_000 },
  ).catch(() => null);
  if (alive?.exitCode === 0) return;

  await run(
    [
      `mkdir -p ${shellQuote(CODE_CONFIG_ROOT)}`,
      `if [ -f ${shellQuote(paths.pid)} ]; then kill "$(cat ${shellQuote(
        paths.pid,
      )})" 2>/dev/null || true; fi`,
      `nohup ${shellQuote(CLOUDFLARED_BIN)} tunnel --no-autoupdate run > ${shellQuote(
        paths.log,
      )} 2>&1 < /dev/null &`,
      `echo $! > ${shellQuote(paths.pid)}`,
    ].join("\n"),
    { env: { TUNNEL_TOKEN: token }, timeoutMs: 20_000 },
  );
}

async function waitForTunnel(account: string, tunnelId: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const tunnel = await cloudflare<{ status?: string }>(
        `/accounts/${account}/cfd_tunnel/${tunnelId}`,
      );
      if (tunnel.status === "healthy" || tunnel.status === "degraded") return;
    } catch {
      // The API can briefly report the tunnel before its connector registers.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  throw new Error("The rocko.live preview tunnel did not become reachable.");
}

export async function ensureCloudflarePreviewTunnel(input: {
  workspaceId: string;
  port: number;
  run: TunnelRun;
  prefix?: string;
  /** Explicit hostname to publish instead of the p-<hash> preview name. */
  hostname?: string;
  /** Resolve this zone by name instead of trusting the global zone id. */
  zoneName?: string;
  /** Durable process launcher for the cloudflared connector. */
  start?: TunnelStart;
}): Promise<string> {
  if (!isCloudflarePreviewTunnelConfigured()) {
    throw new Error(
      "Cloudflare previews are not configured. Set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID and ROCKO_CODE_PREVIEW_DOMAIN.",
    );
  }
  const account = accountId();
  const zone = input.zoneName
    ? await lookupZoneId(input.zoneName)
    : await resolveZoneId();
  const hostname =
    input.hostname ||
    previewTunnelHostname(input.workspaceId, input.port, input.prefix);
  const tunnel = await ensureTunnelRecord(
    account,
    `rocko-${hostname.split(".")[0]}`,
    hostname,
    input.port,
  );
  await ensureDnsRecord(zone, hostname, tunnel.id);
  await confirmDnsRecord(zone, hostname);
  const token = await cloudflare<string>(
    `/accounts/${account}/cfd_tunnel/${tunnel.id}/token`,
  );
  await ensureCloudflared(input.run);
  await startCloudflared(input.run, input.port, token, input.start);
  await waitForTunnel(account, tunnel.id);
  return `https://${hostname}`;
}

export async function stopCloudflarePreviewTunnel(input: {
  port: number | null | undefined;
  run: TunnelRun;
}): Promise<void> {
  if (!input.port || !isCloudflarePreviewTunnelConfigured()) return;
  const paths = tunnelPaths(input.port);
  await input.run(
    `if [ -f ${shellQuote(paths.pid)} ]; then kill "$(cat ${shellQuote(
      paths.pid,
    )})" 2>/dev/null || true; rm -f ${shellQuote(paths.pid)}; fi`,
    { timeoutMs: 10_000 },
  ).catch(() => undefined);
  await input.run(`pkill -f 'cloudflared.*tunnel' >/dev/null 2>&1 || true`, {
    timeoutMs: 10_000,
  }).catch(() => undefined);
}
