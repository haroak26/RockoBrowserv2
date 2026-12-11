import { createSign } from "node:crypto";
import type { GitHubBranch, GitHubInstallationInfo, GitHubRepo } from "../../../shared/rocko-code/types";
import {
  githubAppConfigured,
  githubAppId,
  githubAppPrivateKey,
  codeManageUrl,
} from "./config";

const API = "https://api.github.com";
const ACCEPT = "application/vnd.github+json";

export class GitHubAppError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "GitHubAppError";
    this.status = status;
  }
}

function base64url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

let cachedJwt: { value: string; expiresAt: number } | null = null;

export function appJwt(): string {
  if (!githubAppConfigured()) {
    throw new GitHubAppError("GitHub App is not configured.", 503);
  }
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt && cachedJwt.expiresAt > Date.now() + 60_000) return cachedJwt.value;
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iat: now - 60,
      exp: now + 9 * 60,
      iss: githubAppId(),
    }),
  );
  const body = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(body);
  signer.end();
  let signature: Buffer;
  try {
    signature = signer.sign(githubAppPrivateKey());
  } catch {
    throw new GitHubAppError("GitHub App private key is invalid.", 503);
  }
  const value = `${body}.${base64url(signature)}`;
  cachedJwt = { value, expiresAt: Date.now() + 8 * 60_000 };
  return value;
}

function headers(authorization: string): HeadersInit {
  return {
    Accept: ACCEPT,
    Authorization: authorization,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Rocko-Code",
  };
}

async function readError(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { message?: unknown };
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message.trim();
    }
  } catch {
  }
  if (response.status === 401) return "GitHub authentication failed.";
  if (response.status === 403) return "GitHub denied this action.";
  if (response.status === 404) return "GitHub could not find that resource.";
  if (response.status === 422) return "GitHub rejected that request.";
  return `GitHub request failed (${response.status}).`;
}

async function githubJson<T>(
  url: string,
  authorization: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        ...headers(authorization),
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch {
    throw new GitHubAppError("GitHub is unreachable right now.", 502);
  }
  if (!response.ok) {
    throw new GitHubAppError(await readError(response), response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function installationToken(installationId: string): Promise<string> {
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const created = await githubJson<{ token: string; expires_at: string }>(
    `${API}/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    `Bearer ${appJwt()}`,
    { method: "POST", body: "{}" },
  );
  const expiresAt = Date.parse(created.expires_at);
  tokenCache.set(installationId, {
    token: created.token,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : Date.now() + 50 * 60_000,
  });
  return created.token;
}

export function forgetInstallationToken(installationId: string): void {
  tokenCache.delete(installationId);
}

interface GitHubInstallationPayload {
  id: number;
  account?: {
    login?: string;
    type?: string;
    avatar_url?: string | null;
  } | null;
}

export async function getInstallation(
  installationId: string,
): Promise<GitHubInstallationInfo> {
  const payload = await githubJson<GitHubInstallationPayload>(
    `${API}/app/installations/${encodeURIComponent(installationId)}`,
    `Bearer ${appJwt()}`,
  );
  const login = payload.account?.login?.trim();
  if (!login) throw new GitHubAppError("GitHub installation has no account.", 404);
  return {
    installationId: String(payload.id ?? installationId),
    accountLogin: login,
    accountType: payload.account?.type?.trim() || "User",
    avatarUrl: payload.account?.avatar_url ?? null,
  };
}

interface GitHubRepoPayload {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch?: string;
  description?: string | null;
  language?: string | null;
  updated_at?: string | null;
  owner?: { login?: string; avatar_url?: string | null } | null;
}

function repoFromPayload(repo: GitHubRepoPayload, installationId: string): GitHubRepo {
  const owner = repo.owner?.login?.trim() || repo.full_name.split("/")[0] || "";
  return {
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    owner,
    ownerAvatarUrl: repo.owner?.avatar_url ?? null,
    private: Boolean(repo.private),
    defaultBranch: repo.default_branch?.trim() || "main",
    description: repo.description?.trim() || null,
    language: repo.language?.trim() || null,
    updatedAt: repo.updated_at ?? null,
    installationId,
  };
}

const repoCache = new Map<string, { repos: GitHubRepo[]; fetchedAt: number }>();
const REPO_CACHE_MS = 60_000;

export function forgetRepoCache(installationId?: string): void {
  if (installationId) repoCache.delete(installationId);
  else repoCache.clear();
}

export async function listInstallationRepos(
  installationId: string,
  options: { fresh?: boolean } = {},
): Promise<GitHubRepo[]> {
  const cached = repoCache.get(installationId);
  if (!options.fresh && cached && Date.now() - cached.fetchedAt < REPO_CACHE_MS) {
    return cached.repos;
  }
  const token = await installationToken(installationId);
  const repos: GitHubRepo[] = [];
  for (let page = 1; page <= 5; page += 1) {
    const payload = await githubJson<{ repositories?: GitHubRepoPayload[] }>(
      `${API}/installation/repositories?per_page=100&page=${page}`,
      `Bearer ${token}`,
    );
    const batch = payload.repositories ?? [];
    repos.push(...batch.map((repo) => repoFromPayload(repo, installationId)));
    if (batch.length < 100) break;
  }
  const sorted = repos.sort((left, right) =>
    (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""),
  );
  repoCache.set(installationId, { repos: sorted, fetchedAt: Date.now() });
  return sorted;
}

export async function getRepo(
  installationId: string,
  owner: string,
  repo: string,
): Promise<GitHubRepo> {
  const token = await installationToken(installationId);
  const payload = await githubJson<GitHubRepoPayload>(
    `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    `Bearer ${token}`,
  );
  return repoFromPayload(payload, installationId);
}

interface GitHubBranchPayload {
  name: string;
  commit?: { sha?: string } | null;
}

export async function listBranches(
  installationId: string,
  owner: string,
  repo: string,
): Promise<GitHubBranch[]> {
  const token = await installationToken(installationId);
  const branches: GitHubBranch[] = [];
  for (let page = 1; page <= 3; page += 1) {
    const payload = await githubJson<GitHubBranchPayload[]>(
      `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100&page=${page}`,
      `Bearer ${token}`,
    );
    branches.push(
      ...payload.map((branch) => ({
        name: branch.name,
        commitSha: branch.commit?.sha ?? null,
      })),
    );
    if (payload.length < 100) break;
  }
  return branches;
}

interface GitHubPullPayload {
  number: number;
  html_url: string;
  head?: { ref?: string } | null;
}

export async function findOpenPullRequest(
  installationId: string,
  owner: string,
  repo: string,
  head: string,
  base: string,
): Promise<GitHubPullPayload | null> {
  const token = await installationToken(installationId);
  const params = new URLSearchParams({
    state: "open",
    head: `${owner}:${head}`,
    base,
  });
  const pulls = await githubJson<GitHubPullPayload[]>(
    `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?${params.toString()}`,
    `Bearer ${token}`,
  );
  return pulls.find((pull) => pull.head?.ref === head) ?? pulls[0] ?? null;
}

export async function createPullRequest(
  installationId: string,
  input: {
    owner: string;
    repo: string;
    title: string;
    head: string;
    base: string;
    body?: string;
  },
): Promise<{ number: number; url: string; created: boolean }> {
  const token = await installationToken(installationId);
  try {
    const pull = await githubJson<GitHubPullPayload>(
      `${API}/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/pulls`,
      `Bearer ${token}`,
      {
        method: "POST",
        body: JSON.stringify({
          title: input.title,
          head: input.head,
          base: input.base,
          body: input.body || "",
        }),
      },
    );
    return { number: pull.number, url: pull.html_url, created: true };
  } catch (error) {
    if (error instanceof GitHubAppError && error.status === 422) {
      const existing = await findOpenPullRequest(
        installationId,
        input.owner,
        input.repo,
        input.head,
        input.base,
      );
      if (existing) {
        return {
          number: existing.number,
          url: existing.html_url,
          created: false,
        };
      }
    }
    throw error;
  }
}

export function manageInstallationsUrl(): string {
  return codeManageUrl();
}
