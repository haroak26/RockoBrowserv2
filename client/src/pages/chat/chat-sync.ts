import { sanitizeChatTitle } from "@shared/title";
import type { Chat } from "./chat-data";

const BASE = "/api/rocko/chats";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) {
    throw new Error(`Chat sync failed (${response.status})`);
  }
  return (await response.json()) as T;
}

function isChat(value: unknown): value is Chat {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    typeof record.updatedAt === "number" &&
    Array.isArray(record.messages)
  );
}

export async function fetchServerChats(): Promise<Chat[]> {
  const payload = await request<{ chats?: unknown }>(BASE);
  return Array.isArray(payload.chats)
    ? payload.chats.filter(isChat).map((chat) => {
        const title = sanitizeChatTitle(chat.title);
        return title && title !== chat.title ? { ...chat, title } : chat;
      })
    : [];
}

export async function saveServerChat(chat: Chat): Promise<void> {
  await request(`${BASE}/${encodeURIComponent(chat.id)}`, {
    method: "PUT",
    body: JSON.stringify({ chat }),
  });
}

export async function deleteServerChat(id: string): Promise<void> {
  await request(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Keep the newest copy of each chat when local and server copies disagree. */
export function mergeChats(local: Chat[], remote: Chat[]): Chat[] {
  const merged = new Map<string, Chat>();
  for (const chat of remote) merged.set(chat.id, chat);
  for (const chat of local) {
    const existing = merged.get(chat.id);
    if (!existing || chat.updatedAt > existing.updatedAt) {
      merged.set(chat.id, chat);
    }
  }
  return [...merged.values()].sort((left, right) => right.updatedAt - left.updatedAt);
}
