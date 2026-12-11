import { cloudflareWorkerName, isCloudflareSandboxConfigured } from "./cloudflare";
import * as cloudflare from "./cloudflare";
import * as daytona from "./daytona";
import * as health from "./health";
import { daytonaIdleSeconds, isDaytonaConfigured } from "../daytona/client";
import type {
  SandboxCommandResult,
  SandboxFileEntry,
  SandboxProvider,
  SandboxRunOptions,
  SandboxSummary,
  SandboxTerminal,
  SandboxTerminalOptions,
} from "./types";
import type { SandboxHealth } from "./health";

export type {
  SandboxCommandResult,
  SandboxFileEntry,
  SandboxProvider,
  SandboxRunOptions,
  SandboxSummary,
  SandboxTerminal,
  SandboxTerminalOptions,
} from "./types";
export type { SandboxHealth, SandboxHealthState } from "./health";

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

/**
 * Daytona is the primary provider. Cloudflare remains available as an explicit
 * bridge fallback.
 */
export function sandboxProvider(): SandboxProvider | null {
  const forced = env("ROCKO_SANDBOX_PROVIDER").toLowerCase();
  if (forced === "daytona") {
    return isDaytonaConfigured() ? "daytona" : null;
  }
  if (forced === "cloudflare") {
    return isCloudflareSandboxConfigured() ? "cloudflare" : null;
  }
  if (isDaytonaConfigured()) return "daytona";
  if (isCloudflareSandboxConfigured()) return "cloudflare";
  return null;
}

export function isSandboxConfigured(): boolean {
  return sandboxProvider() !== null;
}

/**
 * Returns a human-readable message when the sandbox credentials are present but
 * unusable (for example an expired Daytona key). Returns null when the provider
 * looks healthy or cannot be cheaply probed.
 */
export async function sandboxCredentialsError(): Promise<string | null> {
  if (sandboxProvider() === "daytona") {
    return daytona.probeDaytonaAuth();
  }
  return null;
}

/**
 * The full health of the sandbox provider: whether it is configured, whether
 * the credentials work, and whether the provider is reachable at all.
 */
export async function sandboxHealth(): Promise<SandboxHealth> {
  const provider = sandboxProvider();
  return health.sandboxHealth(provider);
}

export function sandboxProviderLabel(): string {
  const provider = sandboxProvider();
  if (provider === "daytona") return "Daytona";
  if (provider === "cloudflare") return "Cloudflare Sandbox";
  return "Sandbox";
}

export function sandboxMissingConfigMessage(): string {
  return "The sandbox is not configured. Add DAYTONA_API_KEY (or configure the Cloudflare bridge).";
}

function requireProvider(): SandboxProvider {
  const provider = sandboxProvider();
  if (!provider) throw new Error(sandboxMissingConfigMessage());
  return provider;
}

export function sandboxTimeoutMs(): number {
  const provider = sandboxProvider();
  if (provider === "cloudflare") return cloudflare.sandboxTimeoutMs();
  return 15 * 60_000;
}

export function sandboxIdleTimeoutMs(): number {
  const provider = sandboxProvider();
  if (provider === "cloudflare") return cloudflare.sandboxIdleTimeoutMs();
  return daytonaIdleSeconds() * 1000;
}

export function sandboxTemplate(): string {
  const provider = sandboxProvider();
  if (provider === "cloudflare") return cloudflareWorkerName();
  return "daytona-linux";
}

export async function resolveSandboxId(
  owner: string,
  sandboxId?: string | null,
): Promise<string> {
  const provider = requireProvider();
  if (provider === "daytona") {
    return (await daytona.resolveDaytonaSandbox(owner, sandboxId)).id;
  }
  return cloudflare.cloudflareSandboxId(owner);
}

export async function sandboxStatus(
  owner: string,
  sandboxId?: string | null,
): Promise<SandboxSummary> {
  if (!isSandboxConfigured()) {
    return {
      configured: false,
      provider: sandboxProvider(),
      sandboxId: null,
      template: null,
      state: null,
      startedAt: null,
      endAt: null,
      cpuCount: null,
      memoryMB: null,
    };
  }
  if (sandboxProvider() === "daytona") {
    return daytona.daytonaSandboxStatus(owner, sandboxId);
  }
  return cloudflare.cloudflareSandboxStatus(owner, sandboxId);
}

export async function startSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<SandboxSummary> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.startDaytonaSandbox(owner, sandboxId);
  }
  return cloudflare.startCloudflareSandbox(owner, sandboxId);
}

/** Stop compute but keep the disk, so a wake restores the workspace in place. */
export async function pauseSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<void> {
  if (!isSandboxConfigured()) return;
  if (sandboxProvider() === "daytona") {
    return daytona.pauseDaytonaSandbox(owner, sandboxId);
  }
  // Cloudflare's stop deletes the sandbox, so do not destroy the disk to pause.
  // Its own idle policy suspends the container instead.
}

export async function stopSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<void> {
  if (!isSandboxConfigured()) return;
  if (sandboxProvider() === "daytona") {
    return daytona.stopDaytonaSandbox(owner, sandboxId);
  }
  return cloudflare.stopCloudflareSandbox(owner, sandboxId);
}

export async function runSandboxCommand(
  owner: string,
  input: SandboxRunOptions,
): Promise<SandboxCommandResult> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.runDaytonaCommand(owner, input);
  }
  return cloudflare.runCloudflareCommand(owner, input);
}

export async function writeSandboxFile(
  owner: string,
  path: string,
  data: string | Uint8Array,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string }> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.writeDaytonaFile(owner, path, data, sandboxId);
  }
  return cloudflare.writeCloudflareFile(owner, path, data, sandboxId);
}

export async function readSandboxFile(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; content: string }> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.readDaytonaFile(owner, path, sandboxId);
  }
  return cloudflare.readCloudflareFile(owner, path, sandboxId);
}

export async function readSandboxBytes(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; bytes: Uint8Array }> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.readDaytonaBytes(owner, path, sandboxId);
  }
  return cloudflare.readCloudflareBytes(owner, path, sandboxId);
}

export async function downloadSandboxFile(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; url: string }> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.downloadDaytonaFile(owner, path, sandboxId);
  }
  return cloudflare.downloadCloudflareFile(owner, path, sandboxId);
}

export async function listSandboxFiles(
  owner: string,
  path = "/workspace",
  sandboxId?: string | null,
): Promise<{
  sandboxId: string;
  path: string;
  entries: SandboxFileEntry[];
}> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.listDaytonaFiles(owner, path, sandboxId);
  }
  return cloudflare.listCloudflareFiles(owner, path, sandboxId);
}

/**
 * Open an interactive terminal in the sandbox. Daytona hands back a real PTY;
 * the Cloudflare bridge only exposes an exec API, so it serves a line oriented
 * shell with the same wire contract.
 */
export async function openSandboxTerminal(
  owner: string,
  options: SandboxTerminalOptions = {},
  sandboxId?: string | null,
): Promise<SandboxTerminal> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.openDaytonaTerminal(owner, options, sandboxId);
  }
  return cloudflare.openCloudflareTerminal(owner, options, sandboxId);
}

export async function exposeSandboxPort(
  owner: string,
  port: number,
  sandboxId?: string | null,
  options: { name?: string; quick?: boolean; fresh?: boolean } = {},
): Promise<{ sandboxId: string; port: number; url: string; name?: string | null }> {
  requireProvider();
  if (sandboxProvider() === "daytona") {
    return daytona.exposeDaytonaPort(owner, port, sandboxId, options);
  }
  return cloudflare.exposeCloudflarePort(owner, port, sandboxId, options);
}

export { cloudflareSandboxId } from "./cloudflare";
export { daytonaComputerSandbox, daytonaVncUrl } from "./daytona";
