import { createHash } from "node:crypto";
import { Daytona } from "@daytona/sdk";

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

let client: Daytona | null = null;

export function daytonaApiKey(): string {
  return env("DAYTONA_API_KEY") || env("ROCKO_DAYTONA_API_KEY");
}

export function isDaytonaConfigured(): boolean {
  return Boolean(daytonaApiKey());
}

export function daytonaApiUrl(): string | undefined {
  const value = env("DAYTONA_API_URL") || env("DAYTONA_V2_API_URL");
  return value || undefined;
}

const DEFAULT_V2_API_URL = "https://app.daytona.io/api/v2";

/** The Daytona v2 API root, used for health probes that bypass the SDK. */
export function daytonaBaseUrl(): string {
  return (daytonaApiUrl() || DEFAULT_V2_API_URL).replace(/\/+$/, "");
}

export function daytonaRegion(): string {
  return env("DAYTONA_TARGET") || env("DAYTONA_REGION");
}

export function daytona(): Daytona {
  if (!client) {
    const apiKey = daytonaApiKey();
    if (!apiKey) {
      throw new Error("Daytona is not configured. Set DAYTONA_API_KEY.");
    }
    client = new Daytona({
      apiKey,
      ...(daytonaApiUrl() ? { apiUrl: daytonaApiUrl() } : {}),
    });
  }
  return client;
}

export function daytonaV2() {
  return daytona().v2;
}

export async function closeDaytona(): Promise<void> {
  const current = client;
  client = null;
  await current?.close().catch(() => undefined);
}

export function daytonaName(prefix: string, owner: string): string {
  const digest = createHash("sha256").update(owner).digest("hex").slice(0, 20);
  return `${prefix}-${digest}`;
}

export function daytonaOwnerLabel(owner: string): string {
  return createHash("sha256").update(owner).digest("hex").slice(0, 32);
}

export function daytonaResources(): {
  cpu: number;
  memory: number;
  disk: number;
} {
  const cpu = Number.parseFloat(env("ROCKO_DAYTONA_CPU") || "2");
  const memory = Number.parseFloat(env("ROCKO_DAYTONA_MEMORY") || "4");
  const disk = Number.parseFloat(env("ROCKO_DAYTONA_DISK") || "10");
  return {
    cpu: Number.isFinite(cpu) && cpu >= 1 && cpu <= 16 ? cpu : 2,
    memory: Number.isFinite(memory) && memory >= 1 && memory <= 64 ? memory : 4,
    disk: Number.isFinite(disk) && disk >= 5 && disk <= 100 ? disk : 10,
  };
}

export function daytonaIdleSeconds(): number {
  const value = Number.parseInt(env("ROCKO_DAYTONA_IDLE_SECONDS") || "", 10);
  return Number.isFinite(value) && value >= 60 && value <= 24 * 60 * 60
    ? value
    : 15 * 60;
}

