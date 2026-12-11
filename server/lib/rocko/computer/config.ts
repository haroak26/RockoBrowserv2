import { isDaytonaConfigured } from "../../daytona/client";

export type ComputerProvider = "daytona";
export type ComputerBrowser = "chrome" | "chromium";
export type ComputerReasoning = "none" | "low" | "medium" | "high" | "max";

export interface ComputerConfig {
  enabled: boolean;
  provider: ComputerProvider;
  browser: ComputerBrowser;
  cleanDesktop: boolean;
  resolution: [number, number];
  dpi: number;
  timeoutMs: number;
  idleTimeoutMs: number;
  maxSteps: number;
  maxWallMs: number;
  planReasoning: ComputerReasoning;
  stepReasoning: ComputerReasoning;
  recoveryReasoning: ComputerReasoning;
  maxSessionsPerOwner: number;
  allowGuests: boolean;
}

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

function flag(name: string, fallback: boolean): boolean {
  const value = env(name).toLowerCase();
  if (!value) return fallback;
  return !["0", "false", "no", "off"].includes(value);
}

function reasoning(
  name: string,
  fallback: ComputerReasoning,
): ComputerReasoning {
  const value = env(name).toLowerCase();
  return value === "none" ||
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "max"
    ? value
    : fallback;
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

function resolution(value: string): [number, number] {
  const match = /^(\d{3,5})x(\d{3,5})$/i.exec(value.trim());
  if (!match) return [1280, 800];
  const width = Math.min(1920, Math.max(800, Number.parseInt(match[1] as string, 10)));
  const height = Math.min(1200, Math.max(600, Number.parseInt(match[2] as string, 10)));
  return [width, height];
}

function computerProvider(): ComputerProvider {
  return "daytona";
}

export function computerConfig(): ComputerConfig {
  return {
    enabled: flag("ROCKO_COMPUTER_ENABLED", true),
    provider: computerProvider(),
    browser: env("ROCKO_COMPUTER_BROWSER").toLowerCase() === "chromium" ? "chromium" : "chrome",
    cleanDesktop: flag("ROCKO_COMPUTER_CLEAN_DESKTOP", true),
    resolution: resolution(env("ROCKO_COMPUTER_RESOLUTION") || "1024x640"),
    dpi: number("ROCKO_COMPUTER_DPI", 96, 72, 192),
    timeoutMs: number("ROCKO_COMPUTER_TIMEOUT_MS", 15 * 60_000, 60_000, 60 * 60_000),
    idleTimeoutMs: number(
      "ROCKO_COMPUTER_IDLE_TIMEOUT_MS",
      3 * 60_000,
      30_000,
      30 * 60_000,
    ),
    maxSteps: number("ROCKO_COMPUTER_MAX_STEPS", 30, 1, 40),
    maxWallMs: number(
      "ROCKO_COMPUTER_MAX_WALL_MS",
      8 * 60_000,
      10_000,
      20 * 60_000,
    ),
    planReasoning: reasoning("ROCKBOT_COMPUTER_REASONING", "low"),
    stepReasoning: reasoning("ROCKBOT_COMPUTER_STEP_REASONING", "none"),
    recoveryReasoning: reasoning("ROCKBOT_COMPUTER_RECOVERY_REASONING", "low"),
    maxSessionsPerOwner: number("ROCKO_COMPUTER_MAX_SESSIONS", 1, 1, 3),
    allowGuests: flag("ROCKO_COMPUTER_ALLOW_GUESTS", false),
  };
}

export function isComputerConfigured(): boolean {
  const config = computerConfig();
  return config.enabled && isDaytonaConfigured();
}
