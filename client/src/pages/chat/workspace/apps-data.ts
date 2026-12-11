export interface ConnectedApp {
  id: string;
  name: string;
  url: string;
  description: string;
  repoUrl: string;
  branch: string;
  createdAt: number;
  updatedAt: number;
}

type StoredApp = Record<string, unknown>;

const STORAGE_KEY = "rocko.connected-apps.v1";

export function normalizeAppUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function appHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function appNameFromUrl(url: string): string {
  const host = appHostname(url);
  const base = host.split(".")[0] ?? host;
  const words = base.replace(/[-_]+/g, " ").trim();
  if (!words) return "New app";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isConnectedApp(value: unknown): value is StoredApp {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && typeof record.url === "string";
}

export function loadConnectedApps(): ConnectedApp[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isConnectedApp).map((app) => {
      const now = Date.now();
      return {
        id: String(app.id),
        name:
          typeof app.name === "string" && app.name.trim()
            ? app.name.trim()
            : appNameFromUrl(String(app.url)),
        url: normalizeAppUrl(String(app.url)) ?? String(app.url),
        description: typeof app.description === "string" ? app.description : "",
        repoUrl: typeof app.repoUrl === "string" ? app.repoUrl : "",
        branch: typeof app.branch === "string" && app.branch.trim() ? app.branch : "main",
        createdAt: typeof app.createdAt === "number" ? app.createdAt : now,
        updatedAt: typeof app.updatedAt === "number" ? app.updatedAt : now,
      };
    });
  } catch {
    return [];
  }
}

export function saveConnectedApps(apps: ConnectedApp[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(apps));
  } catch {
    // Storage can be unavailable or full; pages still work in memory.
  }
}

export function newConnectedAppId(): string {
  return `app-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getConnectedApp(id: string): ConnectedApp | null {
  return loadConnectedApps().find((app) => app.id === id) ?? null;
}

export function createConnectedApp(input: {
  name?: string;
  url: string;
  description?: string;
  repoUrl?: string;
  branch?: string;
}): ConnectedApp {
  const now = Date.now();
  const url = normalizeAppUrl(input.url) ?? input.url;
  const app: ConnectedApp = {
    id: newConnectedAppId(),
    name: input.name?.trim() || appNameFromUrl(url),
    url,
    description: input.description?.trim() ?? "",
    repoUrl: input.repoUrl?.trim() ?? "",
    branch: input.branch?.trim() || "main",
    createdAt: now,
    updatedAt: now,
  };
  const next = [app, ...loadConnectedApps()];
  saveConnectedApps(next);
  return app;
}

export function updateConnectedApp(
  id: string,
  patch: Partial<Pick<ConnectedApp, "name" | "url" | "description" | "repoUrl" | "branch">>,
): ConnectedApp | null {
  let updated: ConnectedApp | null = null;
  const next = loadConnectedApps().map((app) => {
    if (app.id !== id) return app;
    updated = {
      ...app,
      ...patch,
      name: patch.name?.trim() || app.name,
      url: patch.url ? normalizeAppUrl(patch.url) ?? app.url : app.url,
      updatedAt: Date.now(),
    };
    return updated;
  });
  saveConnectedApps(next);
  return updated;
}

export function deleteConnectedApp(id: string): void {
  saveConnectedApps(loadConnectedApps().filter((app) => app.id !== id));
}
