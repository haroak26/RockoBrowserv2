import { readCsrfToken } from "@/lib/csrf-token";

const originalFetch = window.fetch;

const CSRF_HEADER = "x-csrf-token";
const CSRF_ERROR = "Invalid CSRF token";

const getCsrfToken = readCsrfToken;

function isUnsafeMethod(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

function isSameOrigin(input: RequestInfo | URL): boolean {
  if (typeof input === "string") {
    if (input.startsWith("/")) return true;
    try {
      return new URL(input, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  if (input instanceof URL) {
    return input.origin === window.location.origin;
  }
  try {
    return new URL(input.url).origin === window.location.origin;
  } catch {
    return false;
  }
}

/** A copy of `request` carrying `token`, or the current cookie token if omitted. */
function withCsrfToken(request: Request, token = getCsrfToken()): Request {
  if (!token) return request;
  const headers = new Headers(request.headers);
  headers.set(CSRF_HEADER, token);
  return new Request(request, { headers });
}

/**
 * Mints the double-submit cookie before the first unsafe request. Without this
 * a brand-new browser (or one that just logged out) posts before any safe
 * request has populated XSRF-TOKEN, and the server rejects the first attempt.
 */
async function fetchCsrfToken(): Promise<string | null> {
  try {
    const res = await originalFetch.call(window, "/api/csrf", {
      credentials: "include",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    if (!res.ok) {
      // Older API deployments do not have /api/csrf yet. Any safe request
      // mints the cookie, so use the config endpoint as a compatibility
      // fallback instead of failing the first sign-in after a deploy.
      await originalFetch.call(window, "/api/config", {
        credentials: "include",
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      return getCsrfToken();
    }
    const body = (await res.json().catch(() => null)) as { token?: unknown } | null;
    return typeof body?.token === "string" ? body.token : getCsrfToken();
  } catch {
    return getCsrfToken();
  }
}

window.fetch = async function fetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  let request: Request;
  try {
    request = input instanceof Request && !init ? input : new Request(input, init);
  } catch {
    // Preserve native fetch's rejected-promise behavior for invalid input.
    return originalFetch.call(window, input, init);
  }
  const method = request.method;

  if (!isUnsafeMethod(method) || !isSameOrigin(input)) {
    return originalFetch.call(window, request);
  }

  let token = getCsrfToken();
  if (!token) token = await fetchCsrfToken();

  // Clone so the body can be replayed if the token needs refreshing below.
  const first = withCsrfToken(request, token);
  let res = await originalFetch.call(window, first.clone());
  if (res.status !== 403) return res;

  // The token can go stale when the server-side session is replaced or
  // expires (logout, password reset, a pruned session). The 403 response
  // mints and sets a fresh XSRF-TOKEN cookie, so refresh and replay once
  // instead of surfacing "Invalid CSRF token" to the user.
  const text = await res.clone().text().catch(() => "");
  if (!text.includes(CSRF_ERROR)) return res;
  const refreshed = await fetchCsrfToken();
  if (!refreshed) return res;
  res = await originalFetch.call(window, withCsrfToken(first.clone(), refreshed));
  return res;
};
