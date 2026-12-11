import { cloudflareBaseUrl, isCloudflareSandboxConfigured } from "./cloudflare";
import { daytonaBaseUrl, isDaytonaConfigured } from "../daytona/client";
import type { SandboxProvider } from "./types";

/**
 * Why the sandbox is or is not usable.
 *
 * - `ok`             the provider answered and the credentials work.
 * - `not_configured` no provider is configured for this deployment.
 * - `auth_rejected`  the credentials are present but the provider refused them.
 * - `unreachable`    the provider could not be reached (network or outage).
 * - `at_capacity`    the provider is running out of sandboxes.
 */
export type SandboxHealthState =
  | "ok"
  | "not_configured"
  | "auth_rejected"
  | "unreachable"
  | "at_capacity";

export interface SandboxHealth {
  state: SandboxHealthState;
  provider: SandboxProvider | null;
  /** A short, user-facing explanation. Null when everything is fine. */
  message: string | null;
  checkedAt: string;
}

const PROBE_TTL_MS = 30_000;

const cache = new Map<string, { at: number; health: SandboxHealth }>();

function messageFor(state: SandboxHealthState, provider: SandboxProvider | null): string | null {
  switch (state) {
    case "ok":
      return null;
    case "not_configured":
      return provider === "cloudflare"
        ? "The sandbox is not configured. Set SANDBOX_API_URL and SANDBOX_API_KEY for the sandbox bridge."
        : "The sandbox is not configured. Add DAYTONA_API_KEY (or configure the Cloudflare bridge).";
    case "auth_rejected":
      return provider === "cloudflare"
        ? "The sandbox rejected the bridge token. Check SANDBOX_API_KEY against the sandbox bridge Worker."
        : "The sandbox rejected its credentials. Set a valid DAYTONA_API_KEY, then retry.";
    case "unreachable":
      return "The sandbox is unreachable right now. Saved files still work.";
    case "at_capacity":
      return "The sandbox is at capacity. Retry in a moment.";
  }
}

function build(
  state: SandboxHealthState,
  provider: SandboxProvider | null,
): SandboxHealth {
  return {
    state,
    provider,
    message: messageFor(state, provider),
    checkedAt: new Date().toISOString(),
  };
}

function classifyStatus(status: number): SandboxHealthState {
  if (status === 401 || status === 403) return "auth_rejected";
  if (status === 503) return "at_capacity";
  return "unreachable";
}

async function probeDaytona(): Promise<SandboxHealth> {
  const base = daytonaBaseUrl();
  if (!base) return build("not_configured", "daytona");
  try {
    const response = await fetch(`${base}/sandboxes?limit=1`, {
      headers: { Authorization: `Bearer ${process.env.DAYTONA_API_KEY ?? ""}` },
      signal: AbortSignal.timeout(6_000),
    });
    if (response.ok) return build("ok", "daytona");
    return build(classifyStatus(response.status), "daytona");
  } catch {
    return build("unreachable", "daytona");
  }
}

async function probeCloudflare(): Promise<SandboxHealth> {
  const base = await cloudflareBaseUrl();
  if (!base) return build("not_configured", "cloudflare");
  try {
    const response = await fetch(`${base}/health`, {
      headers: {
        Authorization: `Bearer ${process.env.SANDBOX_API_KEY ?? ""}`,
      },
      signal: AbortSignal.timeout(6_000),
      cache: "no-store",
    });
    if (response.ok) return build("ok", "cloudflare");
    return build(classifyStatus(response.status), "cloudflare");
  } catch {
    return build("unreachable", "cloudflare");
  }
}

/**
 * Report whether the sandbox can be reached right now.
 *
 * The status endpoint uses this so the UI can say "the sandbox is down" instead
 * of leaving the user with an empty file tree and no explanation.
 */
export async function sandboxHealth(
  provider: SandboxProvider | null,
  force = false,
): Promise<SandboxHealth> {
  if (!provider) return build("not_configured", null);

  const cached = cache.get(provider);
  if (!force && cached && Date.now() - cached.at < PROBE_TTL_MS) {
    return cached.health;
  }

  const health =
    provider === "daytona" ? await probeDaytona() : await probeCloudflare();
  cache.set(provider, { at: Date.now(), health });
  return health;
}

/** The provider this deployment would use, without probing it. */
export function activeProvider(): SandboxProvider | null {
  if (isDaytonaConfigured()) return "daytona";
  if (isCloudflareSandboxConfigured()) return "cloudflare";
  return null;
}
