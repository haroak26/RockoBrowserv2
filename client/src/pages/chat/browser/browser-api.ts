export type BrowserStatus = "starting" | "live" | "error" | "stopped";

export interface BrowserSessionView {
  status: BrowserStatus;
  sessionId: string;
  os: "macos" | "linux";
  path: string | null;
  direct: string | null;
  password: string;
  frameUrl: string | null;
  resolution: [number, number];
  startedAt: number | null;
  logs: string[];
  error?: string;
}

export interface BrowserSessionResponse {
  configured: boolean;
  session: BrowserSessionView | null;
}

async function readError(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { message?: unknown };
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message.trim();
    }
  } catch {
    // Fall through.
  }
  if (response.status === 401) return "Sign in to use the browser.";
  return "The browser is unavailable right now.";
}

export async function loadBrowserSession(): Promise<BrowserSessionResponse> {
  const response = await fetch("/api/browser/session", {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as BrowserSessionResponse;
}

export async function startBrowserSession(): Promise<BrowserSessionView> {
  const response = await fetch("/api/browser/session", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(await readError(response));
  const payload = (await response.json()) as { session: BrowserSessionView };
  return payload.session;
}

export async function stopBrowserSession(): Promise<void> {
  const response = await fetch("/api/browser/session", {
    method: "DELETE",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(await readError(response));
  }
}
