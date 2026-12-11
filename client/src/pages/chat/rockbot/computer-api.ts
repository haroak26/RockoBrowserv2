import type {
  ComputerControl,
  ComputerSessionStatus,
} from "@shared/rockbot/events";
import type { RockbotComputerView } from "./turnMachine";

export interface ComputerApiSession {
  sessionId: string;
  chatId: string;
  status: ComputerSessionStatus;
  control: ComputerControl;
  manualChangeAt?: number;
  startedAt: number;
  lastUsedAt: number;
  expiresAt?: number;
  pageTitle?: string;
  pageUrl?: string;
}

export interface ComputerApiView {
  session: ComputerApiSession;
  view: {
    mode: "vnc";
    path: string;
    password: string;
    viewOnly: boolean;
    control: ComputerControl;
  } | null;
  frameUrl: string;
}

async function parseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.trim()) {
      return body.message.trim();
    }
  } catch {
    // Fall through.
  }
  return "The computer preview is unavailable.";
}

export async function fetchComputerView(
  chatId: string,
  sessionId: string,
): Promise<ComputerApiView | null> {
  const query = new URLSearchParams({ sessionId });
  const response = await fetch(
    `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}?${query.toString()}`,
    { credentials: "same-origin", cache: "no-store" },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as ComputerApiView;
}

export async function takeoverComputer(
  chatId: string,
): Promise<ComputerApiView> {
  const response = await fetch(
    `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/takeover`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (response.status === 404) return Promise.reject(new Error("No computer session found."));
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as ComputerApiView;
}

export async function releaseComputer(
  chatId: string,
): Promise<ComputerApiView> {
  const response = await fetch(
    `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/release`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (response.status === 404) return Promise.reject(new Error("No computer session found."));
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as ComputerApiView;
}

export async function resumeComputer(
  chatId: string,
): Promise<ComputerApiView> {
  const response = await fetch(
    `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/resume`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (response.status === 404) return Promise.reject(new Error("No computer session found."));
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as ComputerApiView;
}

export async function stopComputer(chatId: string): Promise<void> {
  const response = await fetch(
    `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/stop`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(await parseError(response));
  }
}

export function computerFrameUrl(chatId: string, tick: number): string {
  return `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/frame?t=${tick}`;
}

export function computerStepLabel(computer: RockbotComputerView): string {
  const last = computer.steps[computer.steps.length - 1];
  return last?.summary ?? computer.summary ?? "Watching the screen";
}
