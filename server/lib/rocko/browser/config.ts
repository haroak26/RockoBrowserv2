import { isDaytonaConfigured } from "../../daytona/client";

export type BrowserOs = "macos" | "linux";

export interface BrowserConfig {
  enabled: boolean;
  os: BrowserOs;
  /** macOS image: `base-macos` or a captured image with Chrome preinstalled. */
  macosImage: string;
  macosRegion: string;
  /** `new` buys a reservation; empty uses an existing one only. */
  macosReservation: string;
  /** Full Daytona region ID for the Linux desktop (defaults to Frankfurt). */
  linuxRegion: string;
  /** Fall back to a Linux Daytona desktop when no Mac is reserved. */
  linuxFallback: boolean;
  resolution: [number, number];
  idleTimeoutMs: number;
  /** Seconds a create may wait for a Mac before giving up. */
  startTimeoutMs: number;
  /** Home page Chrome opens with. */
  homeUrl: string;
}

function env(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function flag(name: string, fallback: boolean): boolean {
  const value = env(name).toLowerCase();
  if (!value) return fallback;
  return !["0", "false", "no", "off"].includes(value);
}

function number(
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(env(name), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
}

/** The Linux computer-use desktop only supports these framebuffer sizes. */
const LINUX_RESOLUTIONS: [number, number][] = [
  [1024, 768],
  [1280, 720],
  [1920, 1080],
];

function resolution(value: string): [number, number] {
  const match = /^(\d{3,5})x(\d{3,5})$/i.exec(value.trim());
  if (!match) return [1280, 720];
  const requested =
    Number.parseInt(match[1] as string, 10) *
    Number.parseInt(match[2] as string, 10);
  return LINUX_RESOLUTIONS.reduce((best, candidate) => {
    const bestArea = best[0] * best[1];
    const area = candidate[0] * candidate[1];
    return Math.abs(area - requested) < Math.abs(bestArea - requested)
      ? candidate
      : best;
  }, LINUX_RESOLUTIONS[1] as [number, number]);
}

/** macOS desktops run at a fixed 1280×800; other sizes are clamped to it. */
function macosResolution(): [number, number] {
  return [1280, 800];
}

export function browserConfig(): BrowserConfig {
  const os = env("ROCKO_BROWSER_OS").toLowerCase() === "macos" ? "macos" : "linux";
  const configured = resolution(env("ROCKO_BROWSER_RESOLUTION") || "1920x1080");
  return {
    enabled: flag("ROCKO_BROWSER_ENABLED", true),
    os,
    macosImage: env("ROCKO_BROWSER_MACOS_IMAGE") || "base-macos",
    macosRegion: env("ROCKO_BROWSER_MACOS_REGION"),
    macosReservation: env("ROCKO_BROWSER_MACOS_RESERVATION"),
    linuxRegion: env("ROCKO_BROWSER_LINUX_REGION", "ROCKO_BROWSER_REGION"),
    linuxFallback: flag("ROCKO_BROWSER_LINUX_FALLBACK", true),
    resolution: os === "macos" ? macosResolution() : configured,
    idleTimeoutMs: number(
      "ROCKO_BROWSER_IDLE_TIMEOUT_MS",
      30 * 60_000,
      60_000,
      6 * 60 * 60_000,
    ),
    startTimeoutMs: number(
      "ROCKO_BROWSER_START_TIMEOUT_MS",
      10 * 60_000,
      30_000,
      30 * 60_000,
    ),
    // Force English results: a Frankfurt VM IP otherwise gets google.de.
    homeUrl:
      env("ROCKO_BROWSER_HOME_URL") ||
      "https://www.google.com/webhp?hl=en&gl=us&gws_rd=cr",
  };
}

export function isBrowserConfigured(): boolean {
  return browserConfig().enabled && isDaytonaConfigured();
}
