import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { persistQueryClient, persistQueryClientRestore } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import {
  activateEncryptedCache as activateEncryption,
  clearEncryptionKey,
} from "@/lib/crypto-cache";
import { fetchWithTimeout, MUTATION_TIMEOUT_MS } from "@/lib/http";
import { readCsrfToken } from "@/lib/csrf-token";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (data) headers["Content-Type"] = "application/json";
  const token = readCsrfToken();
  if (token) headers["x-csrf-token"] = token;

  const res = await fetchWithTimeout(
    url,
    {
      method,
      headers,
      body: data ? JSON.stringify(data) : undefined,
      credentials: "include",
    },
    MUTATION_TIMEOUT_MS,
  );

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey, signal }) => {
    const res = await fetchWithTimeout(queryKey.join("/") as string, {
      credentials: "include",
      signal,
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

/* ── Cache lifecycle ──────────────────────────────────────────────
   The query cache is persisted to encrypted localStorage so reloads
   and revisits render instantly from cache while revalidating in the
   background. It is scoped to the signed-in user and fully wiped
   when the session ends (logout, account deletion, or a 401). */

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
// v3 discards v2 blobs that could contain landing-demo fixtures from older
// builds. A demo workspace must never survive into a signed-in account.
const CACHE_STORAGE_KEY = "waitimo.queryCache.v3";
const CACHE_USER_KEY = "waitimo.cacheUserId";

/** localStorage keys that survive a cache wipe (non-private prefs). */
const LOCAL_STORAGE_KEEP = new Set(["waitimo_cookie_consent"]);

const SESSION_STORAGE_KEYS = [
  "waitimo-prompt",
  "waitimo-landing-prompt",
  "waitimo.agent.clarify.v2",
];

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "returnNull" }),
      refetchInterval: false,
      // Changes made on another device should land when the user returns to
      // this tab. Queries only refetch when their data is stale.
      refetchOnWindowFocus: true,
      staleTime: 5 * 60 * 1000,
      // Must be >= the persister maxAge so restored queries aren't GC'd.
      gcTime: SEVEN_DAYS_MS,
      retry: 1,
      networkMode: "offlineFirst",
    },
    mutations: {
      retry: false,
    },
  },
});

// ── Encrypted persister ────────────────────────────────────────────────
// Uses a plain (unencrypted) persister as a fallback until the encryption
// key is generated on login. Once the key exists, reads/writes go through
// the encrypted storage adapter. This lets the app boot from a warm cache
// (the persisted blob is still readable) while new writes are encrypted.

const plainPersister = createSyncStoragePersister({
  // Storage adapter that tolerates an encrypted cache blob at boot. The cache
  // is AES-encrypted in localStorage after login, but the key lives only in
  // memory for the current page, so a reload/new tab has no way to decrypt
  // the blob. Returning null for those blobs (instead of handing the raw
  // "enc:..." string to JSON.parse) lets the app boot from a cold cache
  // instead of crashing the whole page with an uncaught SyntaxError.
  storage: {
    getItem(key: string) {
      const raw = window.localStorage.getItem(key);
      if (key === CACHE_STORAGE_KEY && typeof raw === "string" && raw.startsWith("enc:")) {
        return null;
      }
      return raw;
    },
    setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
    removeItem: (key: string) => window.localStorage.removeItem(key),
  },
  key: CACHE_STORAGE_KEY,
  throttleTime: 500,
  // Blobs written by older builds can contain a serialized query `promise`
  // (a plain `{}` after JSON round-tripping, not a thenable). Hydration calls
  // `.then` on it and crashes the app at boot, so strip it on the way in.
  deserialize: (cachedString: string) => {
    const client = JSON.parse(cachedString);
    const queries = client?.clientState?.queries;
    if (Array.isArray(queries)) {
      for (const query of queries) {
        if (query && typeof query === "object") delete query.promise;
      }
    }
    return client;
  },
});

let activePersister = plainPersister;

/**
 * Activate encrypted cache after login. Intercepts localStorage so future
 * writes are AES-256-GCM encrypted in-memory. The plain persister continues
 * to handle the serialization format, encryption happens at the storage level.
 * The next natural cache update will write the encrypted blob.
 */
export async function activateEncryptedCache(): Promise<void> {
  await activateEncryption(CACHE_STORAGE_KEY);
}

/**
 * Restore the signed-in cache after a reload. The key lives in sessionStorage
 * for this tab, so the encrypted localStorage blob is readable again without
 * weakening the per-account wipe on logout.
 */
export async function restoreEncryptedCacheOnBoot(): Promise<void> {
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw?.startsWith("enc:")) return;
    await activateEncryptedCache();
    await persistQueryClientRestore({
      queryClient,
      persister: plainPersister,
      maxAge: SEVEN_DAYS_MS,
    });
  } catch (err) {
    console.error("[queryClient] failed to restore encrypted cache:", err);
  }
}

/**
 * Drop cached data that belongs to the previous account or the landing demo,
 * while keeping the `/api/me` query alive.
 *
 * `queryClient.clear()` removes the identity query too. Always-mounted
 * observers of `/api/me` (the workspace provider, app shell data, ...) can be
 * left detached from the cache by that removal, so they never see the newly
 * signed-in user and the app renders "no workspace" until a full reload.
 *
 * Queries that still have mounted observers are reset in place (which notifies
 * them and refetches with the new session); unobserved ones are removed.
 */
function removeAccountQueries(): void {
  const isSessionQuery = (query: { queryKey: readonly unknown[] }) =>
    Array.isArray(query.queryKey) && query.queryKey[0] === "/api/me";

  queryClient.removeQueries({
    predicate: (query) => !isSessionQuery(query) && query.getObserversCount() === 0,
  });
  void queryClient.resetQueries({
    predicate: (query) => !isSessionQuery(query) && query.getObserversCount() > 0,
  });
}

/**
 * Start a freshly authenticated session with no prior account or demo data.
 * The login/onboarding flows call this before prefetching the real workspace.
 */
export function resetSignedInCache(user: unknown): void {
  removeAccountQueries();
  try {
    plainPersister.removeClient();
    if (activePersister !== plainPersister) activePersister.removeClient();
  } catch {}
  if (user) queryClient.setQueryData(["/api/me"], user);
}

/** Demo fixture ids are never valid server ids; never persist or trust them. */
function isDemoFixtureQuery(query: {
  queryKey: readonly unknown[];
  state: { data: unknown };
}): boolean {
  for (const part of query.queryKey) {
    if (typeof part === "string" && (part.includes("demo-acme-labs") || part === "demo-user-1")) {
      return true;
    }
  }
  const data = query.state.data;
  const items = Array.isArray(data) ? data : [data];
  return items.some((item) => {
    if (!item || typeof item !== "object") return false;
    const id = (item as { id?: unknown }).id;
    return typeof id === "string" && id.startsWith("demo-");
  });
}

/**
 * Permanently wipe every trace of app data: the query cache (memory +
 * persisted), app-scoped localStorage, and app-scoped sessionStorage.
 */
export async function wipeAppCache(): Promise<void> {
  clearEncryptionKey();
  try {
    queryClient.clear();
    plainPersister.removeClient();
    // Also remove the encrypted blob if the active persister is different.
    if (activePersister !== plainPersister) {
      activePersister.removeClient();
    }
  } catch {}
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && (key.startsWith("waitimo.") || key.startsWith("waitimo-") || key.startsWith("pastel.") || key.startsWith("pastel-")) && !LOCAL_STORAGE_KEEP.has(key)) {
        keys.push(key);
      }
    }
    keys.forEach((k) => window.localStorage.removeItem(k));
  } catch {}
  try {
    SESSION_STORAGE_KEYS.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {}
}

/* Wipe the cache whenever the session user changes:
   - data === null  → signed out / cookie session ended → wipe everything
   - a different id → a new account signed in → drop the previous account's cache */
let wiping = false;
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== "updated") return;
  const key = event.query.queryKey;
  if (!Array.isArray(key) || key[0] !== "/api/me") return;
  if (wiping) return;
  const data = event.query.state.data as { id?: string } | null | undefined;
  if (data === undefined) return;

  wiping = true;
  const done = () => { wiping = false; };
  try {
    if (data === null || !data.id) {
      // Signed out / session ended. Only wipe if there is something to wipe.
      const hasPersisted = window.localStorage.getItem(CACHE_STORAGE_KEY) !== null
        || window.localStorage.getItem(CACHE_USER_KEY) !== null;
      if (hasPersisted) void wipeAppCache().then(done, done);
      else done();
      return;
    }
    const storedUserId = window.localStorage.getItem(CACHE_USER_KEY);
    if (storedUserId && storedUserId !== data.id) {
      // New account: drop the previous account's data, keep the new user.
      const me = data;
      removeAccountQueries();
      plainPersister.removeClient();
      if (activePersister !== plainPersister) activePersister.removeClient();
      queryClient.setQueryData(["/api/me"], me);
    }
    window.localStorage.setItem(CACHE_USER_KEY, data.id);
  } catch {
    // ignore storage errors
  }
  done();
});

if (typeof window !== "undefined") {
  // Remove the pre-v3 blob: it could contain landing-demo fixtures that were
  // persisted before demo data was isolated.
  try {
    window.localStorage.removeItem("waitimo.queryCache.v2");
  } catch {}

  // A malformed or unreadable cache must never take down the app at boot.
  try {
    persistQueryClient({
      queryClient,
      persister: plainPersister,
      maxAge: SEVEN_DAYS_MS,
      dehydrateOptions: {
        // Only successful queries hold reusable data. Pending queries
        // dehydrate a `promise` that JSON turns into `{}`, which later
        // crashes hydrate with "promise.then is not a function"; failed
        // queries have nothing worth restoring.
        shouldDehydrateQuery: (query) =>
          query.state.status === "success" &&
          // Demo fixtures must never reach a real account's cache.
          !isDemoFixtureQuery(query) &&
          // Auth identity is always revalidated. A persisted /api/me could be
          // a stale demo or another account and would render the wrong
          // workspace after sign-in.
          !(Array.isArray(query.queryKey) && query.queryKey[0] === "/api/me"),
      },
    });
  } catch (err) {
    console.error("[queryClient] failed to restore persisted cache:", err);
    try {
      plainPersister.removeClient();
    } catch {}
  }
}

/* ── Login prefetch ───────────────────────────────────────────────
   Warm exactly the keys the app shell needs immediately after sign-in
   so the first screen renders without a blank gate or waterfall:
   me → projects → (project-scoped) plan. */

async function prefetchKey<T>(
  qc: QueryClient,
  queryKey: unknown[],
  url: string,
  staleTime = 5 * 60 * 1000,
): Promise<T | null> {
  return qc.fetchQuery({
    queryKey,
    queryFn: async () => {
      const res = await fetchWithTimeout(url, { credentials: "include" });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json() as Promise<T>;
    },
    staleTime,
  });
}

export type PrefetchProgress = (step: number, total: number) => void;

const PREFETCH_TOTAL_STEPS = 4;

/**
 * Warm the session after login.
 * Calls `onProgress(step, total)` after each phase completes.
 * Step 1 = /api/me, Step 2 = account cache, Step 3 = no-op, Step 4 = chunk warm.
 *
 * Rocko is chat-first and stores chats locally, so there is no workspace,
 * waitlist or billing payload to prefetch here.
 */
export async function prefetchAppData(
  qc: QueryClient = queryClient,
  onProgress?: PrefetchProgress,
): Promise<void> {
  type User = { id?: string } | null;

  // Step 1: User
  let user = qc.getQueryData<User>(["/api/me"]);
  if (!user) {
    try {
      user = await prefetchKey<User>(qc, ["/api/me"], "/api/me");
    } catch {
      user = null;
    }
  }
  onProgress?.(1, PREFETCH_TOTAL_STEPS);
  if (!user?.id) return;

  // Step 2: Remember which account owns the encrypted cache.
  try {
    window.localStorage.setItem(CACHE_USER_KEY, String(user.id));
  } catch {}
  onProgress?.(2, PREFETCH_TOTAL_STEPS);
  onProgress?.(3, PREFETCH_TOTAL_STEPS);

  // Step 4: Warm the chat chunk while the network is idle so the first
  // message after sign-in doesn't pay the parse cost.
  const warm = () => {
    void import("@/pages/chat/ChatPage");
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(warm, { timeout: 3000 });
  } else {
    setTimeout(warm, 1500);
  }
  onProgress?.(4, PREFETCH_TOTAL_STEPS);
}
