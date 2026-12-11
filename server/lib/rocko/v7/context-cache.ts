import type { V7Evidence, V7Plan, V7Verification } from "./types";

export interface V7TurnContext {
  plan: V7Plan;
  evidence: V7Evidence;
  draft: string;
  verification: V7Verification;
  message: string;
  toolUsed: boolean;
  toolAvailable: boolean;
  createdAt: number;
}

const TTL_MS = 15 * 60_000;
const MAX_ENTRIES = 100;
const store = new Map<string, V7TurnContext>();

function clean(now: number): void {
  for (const [key, value] of store) {
    if (now - value.createdAt > TTL_MS) store.delete(key);
  }
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value as string | undefined;
    if (!oldest) break;
    store.delete(oldest);
  }
}

export function rememberTurnContext(id: string, context: V7TurnContext): void {
  clean(Date.now());
  store.set(id, context);
}

export function recallTurnContext(id: string): V7TurnContext | null {
  clean(Date.now());
  return store.get(id) ?? null;
}

export function forgetTurnContext(id: string): void {
  store.delete(id);
}
