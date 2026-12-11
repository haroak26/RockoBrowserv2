import { createHmac, timingSafeEqual } from "node:crypto";
import { isCloudflareSandboxConfigured } from "../sandbox/cloudflare";
import { isDaytonaConfigured } from "../daytona/client";
import { isSandboxConfigured } from "../sandbox";

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(env(name), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export const OPENCODE_HARNESS_VERSION = "1.19.6";
export const DEFAULT_CODE_MODEL = "deepseek-v4.1-flash";
export const DEFAULT_CODE_SMALL_MODEL = "deepseek-v4.1-flash";
export const DEFAULT_CODE_MODELS = [
  DEFAULT_CODE_MODEL,
  "deepseek-v4-pro",
  "kimi-k2.7-code",
] as const;

const CODE_MODEL_ALIASES: Record<string, string> = {
  "deepseek-v4-1-flash-1017": DEFAULT_CODE_MODEL,
  "mistral-medium-3-5": "deepseek-v4-pro",
  "mistral-small-2603": DEFAULT_CODE_MODEL,
};

export function normalizeCodeModelId(value: string): string {
  const model = value.trim().replace(/^rocko\//, "");
  return CODE_MODEL_ALIASES[model] ?? model;
}

export function codeEnabled(): boolean {
  const value = env("ROCKO_CODE_ENABLED").toLowerCase();
  if (!value) return true;
  return !["0", "false", "no", "off"].includes(value);
}

export function codeModel(): string {
  return normalizeCodeModelId(env("ROCKO_CODE_MODEL") || DEFAULT_CODE_MODEL);
}

export function codeSmallModel(): string {
  return normalizeCodeModelId(
    env("ROCKO_CODE_SMALL_MODEL") || codeModel() || DEFAULT_CODE_SMALL_MODEL,
  );
}

export function codeModels(): string[] {
  const configured = env("ROCKO_CODE_MODELS");
  const values = (configured ? configured.split(",") : [...DEFAULT_CODE_MODELS])
    .map((value) => normalizeCodeModelId(value))
    .filter(Boolean);
  const model = codeModel();
  if (model && !values.includes(model)) values.unshift(model);
  const small = codeSmallModel();
  if (small && !values.includes(small)) values.push(small);
  return [...new Set(values)];
}

export function codeOpencodeApiKey(): string {
  return env("ROCKO_CODE_OPENCODE_API_KEY") || env("OPENCODE_API_KEY");
}

export function codeOpencodeBaseUrl(): string {
  return (
    env("ROCKO_CODE_OPENCODE_BASE_URL") ||
    "https://opencode.ai/inference/go/openai/v1"
  ).replace(/\/+$/, "");
}

export function codeLlmConfigured(): boolean {
  return Boolean(codeOpencodeApiKey());
}

export function codeMaxWorkspaces(): number {
  return envNumber("ROCKO_CODE_MAX_WORKSPACES", 6, 1, 30);
}

export function codeSandboxTimeoutMs(): number {
  return envNumber("ROCKO_CODE_SANDBOX_TIMEOUT_MS", 55 * 60_000, 5 * 60_000, 24 * 60 * 60_000);
}

export function codeIdleTimeoutMs(): number {
  return envNumber("ROCKO_CODE_IDLE_TIMEOUT_MS", 30 * 60_000, 60_000, 6 * 60 * 60_000);
}

export function codeRuntimeKind(): "daytona" | "cloudflare" | "local" {
  const configured = env("ROCKO_CODE_RUNTIME").toLowerCase();
  if (
    configured === "local" ||
    configured === "cloudflare" ||
    configured === "daytona"
  ) {
    return configured;
  }
  if (isDaytonaConfigured()) return "daytona";
  return isCloudflareSandboxConfigured() ? "cloudflare" : "daytona";
}

export function codeOpencodeBin(): string {
  return env("ROCKO_CODE_OPENCODE_BIN") || "rocko-code/bin/opencode";
}

export function codeApiOrigin(): string {
  const explicit = env("ROCKO_CODE_API_ORIGIN");
  if (explicit) return explicit.replace(/\/+$/, "");
  if (codeRuntimeKind() === "local") {
    return `http://127.0.0.1:${env("PORT") || "5000"}`;
  }
  const publicUrl = env("PUBLIC_URL");
  if (publicUrl) return publicUrl.replace(/\/+$/, "");
  return `http://127.0.0.1:${env("PORT") || "5000"}`;
}

export function codeLlmBaseUrl(): string {
  return `${codeApiOrigin()}/api/code/llm/openai/v1`;
}

export function githubAppId(): string {
  return env("GITHUB_APP_ID");
}

export function githubAppSlug(): string {
  return env("GITHUB_APP_SLUG") || "rocko-code";
}

export function githubAppPrivateKey(): string {
  const base64 = env("GITHUB_APP_PRIVATE_KEY_BASE64");
  if (base64) {
    try {
      return Buffer.from(base64, "base64").toString("utf8").replace(/\\n/g, "\n");
    } catch {
      return "";
    }
  }
  return env("GITHUB_APP_PRIVATE_KEY").replace(/\\n/g, "\n");
}

export function githubAppConfigured(): boolean {
  return Boolean(githubAppId() && githubAppPrivateKey());
}

export function codeConfigured(): boolean {
  if (!codeEnabled()) return false;
  if (!githubAppConfigured()) return false;
  if (codeRuntimeKind() === "local") return true;
  return isSandboxConfigured();
}

/**
 * Whether the coding runtime can actually run: a sandbox to execute in and a
 * model to think with. GitHub access is not required — a public repository URL
 * is enough to open a workspace.
 */
export function codeRuntimeConfigured(): boolean {
  if (!codeEnabled() || !codeLlmConfigured()) return false;
  if (codeRuntimeKind() === "local") return true;
  return isSandboxConfigured();
}

export function codeInstallUrl(state: string): string | null {
  if (!githubAppConfigured()) return null;
  const params = new URLSearchParams({ state });
  return `https://github.com/apps/${encodeURIComponent(githubAppSlug())}/installations/new?${params.toString()}`;
}

export function codeManageUrl(): string {
  return "https://github.com/settings/installations";
}

export function codeTokenSecret(): string {
  const explicit = env("ROCKO_CODE_TOKEN_SECRET");
  if (explicit) return explicit;
  const encryption = env("ENCRYPTION_KEY");
  if (encryption) return encryption;
  const session = env("SESSION_SECRET");
  if (session) return session;
  return "rocko-code-development-secret";
}

function sign(value: string): string {
  return createHmac("sha256", codeTokenSecret()).update(value).digest("base64url");
}

export function codeServerPassword(workspaceId: string): string {
  return sign(`opencode-server:${workspaceId}`).slice(0, 40);
}

export function signCodeLlmToken(
  workspaceId: string,
  userId: string,
  ttlMs = 7 * 24 * 60 * 60_000,
): string {
  const exp = Math.floor((Date.now() + ttlMs) / 1000);
  const body = `v1.${workspaceId}.${userId}.${exp}`;
  return `${body}.${sign(`llm:${body}`)}`;
}

export function verifyCodeLlmToken(
  token: string,
): { workspaceId: string; userId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return null;
  const [, workspaceId, userId, expText, signature] = parts;
  const exp = Number.parseInt(expText, 10);
  if (!workspaceId || !userId || !Number.isFinite(exp)) return null;
  if (exp * 1000 < Date.now()) return null;
  const body = `v1.${workspaceId}.${userId}.${expText}`;
  const expected = sign(`llm:${body}`);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return null;
  return timingSafeEqual(left, right) ? { workspaceId, userId } : null;
}
