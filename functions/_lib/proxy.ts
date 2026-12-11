import { APP_ORIGIN, AUTH_HOST, normalizeHost } from "../../shared/host";

export interface ProxyEnv {
  API_ORIGIN?: string;
}

/** Parent domain shared by the app, Stack and standalone auth hosts. */
const SHARED_COOKIE_DOMAIN = ".askrocko.com";
const SHARED_COOKIE_NAMES = /^(?:connect\.sid|XSRF-TOKEN)=/i;

function isRockoHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  return host === "askrocko.com" || host.endsWith(".askrocko.com");
}

function responseSetCookies(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") return withGetter.getSetCookie();
  const raw = headers.get("set-cookie");
  return raw ? [raw] : [];
}

/**
 * Widen session/CSRF cookies to the parent domain so a login minted on
 * auth.askrocko.com is also sent to askrocko.com. The API may already set this
 * domain itself; existing Domain/Domain attributes are left untouched.
 */
function withSharedCookies(response: Response, requestUrl: string): Response {
  if (!isRockoHost(new URL(requestUrl).hostname)) return response;
  const cookies = responseSetCookies(response.headers);
  if (!cookies.length) return response;

  const headers = new Headers(response.headers);
  headers.delete("set-cookie");
  let changed = false;
  for (const cookie of cookies) {
    if (SHARED_COOKIE_NAMES.test(cookie) && !/;\s*domain=/i.test(cookie)) {
      headers.append("set-cookie", `${cookie}; Domain=${SHARED_COOKIE_DOMAIN}`);
      changed = true;
    } else {
      headers.append("set-cookie", cookie);
    }
  }
  if (!changed) return response;
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}


const BODYLESS_METHODS = new Set(["GET", "HEAD"]);

/**
 * Marker the API sets on responses that are identical for every visitor.
 * Only those are stored in the edge cache — private/auth payloads never are.
 */
const CACHE_MARKER = "x-waitimo-cache";

function edgeCache(): Cache | undefined {
  try {
    return typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
  } catch {
    return undefined;
  }
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Forwards a Pages request to the backend API so the browser keeps a single
 * same-origin context (session cookies and CSRF double-submit cookies work
 * unchanged). Set API_ORIGIN to the Render/Railway base URL, e.g.
 * https://waitimo-api.onrender.com
 */
export async function proxyToApi(request: Request, env: ProxyEnv): Promise<Response> {
  const origin = (env.API_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (!origin) {
    return jsonError(502, "API_ORIGIN is not configured for this Pages project");
  }

  let incoming: URL;
  let target: URL;
  try {
    incoming = new URL(request.url);
    target = new URL(incoming.pathname + incoming.search, origin);
  } catch {
    return jsonError(502, "API_ORIGIN is not a valid origin URL");
  }

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("content-length");
  // The API needs the browser-facing host to scope auth cookies. The free-site
  // Worker forwards it for *.askrocko.site; app and custom-domain requests reach
  // Pages directly, so fill it in here when it is missing.
  if (!headers.has("x-forwarded-host")) headers.set("x-forwarded-host", incoming.hostname);
  if (!headers.has("x-forwarded-proto")) {
    headers.set("x-forwarded-proto", incoming.protocol.replace(":", ""));
  }
  // Auth moved to its own product-owned host. The API accepts browser writes
  // from PUBLIC_URL/APP_ORIGINS; present auth-host requests as the canonical
  // app origin while this deployment remains on the shared Render API.
  if (normalizeHost(new URL(request.url).hostname) === AUTH_HOST) {
    headers.delete("origin");
    headers.set("referer", `${APP_ORIGIN}/`);
  }
  // Never forward a client-supplied X-Forwarded-For: replace it with the
  // Cloudflare-verified client address so the API's rate limiting and
  // trust-proxy handling see the real client, not a spoofed value.
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp) {
    headers.set("x-forwarded-for", clientIp);
  } else {
    headers.delete("x-forwarded-for");
  }

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };

  if (!BODYLESS_METHODS.has(request.method.toUpperCase())) {
    const body = await request.arrayBuffer();
    if (body.byteLength > 0) init.body = body;
  }

  const isGet = request.method.toUpperCase() === "GET";
  const cache = edgeCache();
  if (cache && isGet) {
    const hit = await cache.match(request);
    if (hit) return hit;
  }

  try {
    const response = await fetch(target, init);
    const sharedResponse = withSharedCookies(response, request.url);
    if (!cache || !isGet) return sharedResponse;
    // Only server-approved public payloads are cacheable, and never a
    // response that sets cookies (session/CSRF sync).
    if (
      sharedResponse.status !== 200 ||
      sharedResponse.headers.get(CACHE_MARKER) !== "public" ||
      sharedResponse.headers.has("set-cookie")
    ) {
      return sharedResponse;
    }

    const headers = new Headers(sharedResponse.headers);
    headers.delete(CACHE_MARKER);
    const cleaned = new Response(sharedResponse.body, {
      status: sharedResponse.status,
      statusText: sharedResponse.statusText,
      headers,
    });
    await cache.put(request, cleaned.clone());
    return cleaned;
  } catch {
    return jsonError(502, "Upstream API is unreachable");
  }
}
