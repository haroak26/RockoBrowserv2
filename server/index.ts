import express, { type Request, type Response, type NextFunction, type Express } from "express";
import session from "express-session";
import helmet from "helmet";
import PgStore from "connect-pg-simple";
import { registerRoutes } from "./routes";
export { registerRoutes };
import { serveStatic } from "./static";
import { createServer, type Server } from "http";
import { isAuthEnabled, isAuthPath } from "./auth-gate";
import { attachSessionUser, attachSessionSubscriber, sessionCookieDomain } from "./auth";
import { preferNewestAuthCookies } from "./lib/auth-cookies";
import { attachApiKeyUser } from "./mcp-auth";
import { db, pool, sessionPool } from "./db";
import {
  captureServerError,
  initServerObservability,
  requestIdMiddleware,
  requestLogMiddleware,
} from "./lib/observability";
import { assertSchemaCurrent } from "./lib/schema-version";
import { ensurePlatformAdminFromEnv } from "./lib/admin-bootstrap";
import { startJobWorker } from "./lib/jobs";
import { registerEmailJobHandlers } from "./lib/email-jobs";
import { registerRoutineJobHandlers } from "./lib/rocko/routines";
import { expireStaleRuns } from "./lib/rocko/rockbot/runs";
import { startDashboardWorker } from "./lib/rocko/dashboard/service";
import { sql } from "drizzle-orm";
import { randomBytes } from "crypto";
import cookieParser from "cookie-parser";
import { ensureCommunitySchema } from "./lib/community/schema";
import {
  AUTH_ORIGIN,
  LEGACY_LAUNCHBOARD_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  STACK_HOST,
} from "@shared/host";

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

initServerObservability();

export function createApp() {
  const app = express();
  const httpServer = createServer(app);

  app.use(requestIdMiddleware);
  app.use(requestLogMiddleware);

  const rawTrustProxy = process.env.TRUST_PROXY ?? "1";
  const trustProxySetting = rawTrustProxy === "true" ? true : rawTrustProxy === "false" ? false : /^\d+$/.test(rawTrustProxy) ? parseInt(rawTrustProxy, 10) : rawTrustProxy;
  app.set("trust proxy", trustProxySetting);

  // Product auth — and the internal admin — must only ever be driven from
  // origins the app owns. Customer domains proxy the same API through their
  // own Pages project, so this browser Origin check keeps product sessions
  // off white-label origins even if the edge allowlist is misconfigured.
  const PRODUCT_AUTH_PREFIXES = ["/api/auth/", "/api/internal/"];
  const allowedAppOrigins = (): Set<string> => {
    const origins = new Set<string>();
    const add = (value: string | undefined | null) => {
      if (!value) return;
      try {
        const url = new URL(value.trim());
        origins.add(url.origin);
        if (!url.hostname.startsWith("www.")) {
          origins.add(`${url.protocol}//www.${url.hostname}`);
        }
      } catch {
        // Ignore malformed entries rather than locking everyone out.
      }
    };
    add(process.env.PUBLIC_URL);
    add(AUTH_ORIGIN);
    add(`https://${STACK_HOST}`);
    add(`https://${LEGACY_STACK_HOST}`);
    add(`https://${LEGACY_WAITLINE_HOST}`);
    add(`https://${LEGACY_LAUNCHBOARD_HOST}`);
    for (const value of (process.env.APP_ORIGINS ?? "").split(",")) add(value);
    return origins;
  };
  app.use((req, res, next) => {
    // Local/dev/test servers accept any origin; production is locked down.
    if (process.env.NODE_ENV !== "production") return next();
    if (!PRODUCT_AUTH_PREFIXES.some((prefix) => req.path.startsWith(prefix))) return next();
    // Google's redirect comes back as a cross-site navigation (the browser
    // sends Google as the referer), so the OAuth endpoints must skip this
    // origin check — the state parked in the session protects the callback.
    if (req.path.startsWith("/api/auth/v2/google")) return next();
    const raw = req.get("origin") ?? req.get("referer");
    if (!raw) return next(); // Server-to-server callers send no Origin.
    let origin: string;
    try {
      origin = new URL(raw).origin;
    } catch {
      return res.status(403).json({ message: "Invalid origin" });
    }
    if (!allowedAppOrigins().has(origin)) {
      return res
        .status(403)
        .json({ message: "This endpoint is only available on the app domain." });
    }
    next();
  });

  const standardJson = express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  });
  const codeJson = express.json({ limit: '32mb' });
  app.use((req, res, next) =>
    req.path.startsWith("/api/code/llm/")
      ? codeJson(req, res, next)
      : standardJson(req, res, next),
  );
  app.use(express.text({ type: "text/plain", limit: '5mb' }));

  app.use(express.urlencoded({ extended: false }));

  // Auth availability gate (ALLOW_AUTH). Registered before the session so
  // blocked requests get a consistent response without touching the store:
  // browser navigations are redirected to /auth/unavailable and API calls
  // receive a 403.
  app.use((req, res, next) => {
    if (isAuthEnabled() || !isAuthPath(req.path)) return next();
    if (req.method === "GET" || req.method === "HEAD") {
      return res.redirect(302, "/auth/unavailable");
    }
    return res.status(403).json({ message: "Authentication is currently unavailable." });
  });

  // Resolve duplicate session/CSRF cookies to the newest value before
  // express-session and cookie-parser can read the stale host-only copies.
  app.use(preferNewestAuthCookies);

  // Session middleware
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SESSION_SECRET environment variable must be set in production");
    }
    console.warn("[session] SESSION_SECRET not set — generating ephemeral secret (all sessions will be invalidated on restart)");
  }
  const resolvedSecret = sessionSecret || randomBytes(32).toString("hex");
  app.use(
    session({
      secret: resolvedSecret,
      resave: false,
      saveUninitialized: false,
      cookie: (req) => ({
        domain: sessionCookieDomain(req),
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      }),
      store: new (PgStore(session))({
        pool: sessionPool as any,
        tableName: "session",
        schemaName: "public",
        // The `session` table ships in migration 0000. Production never runs
        // DDL at boot; dev/test still self-heal.
        createTableIfMissing: process.env.NODE_ENV !== "production",
        pruneSessionInterval: 60,
      }),
    })
  );

  // Cookie parser — must be before CSRF and session-dependent middleware
  app.use(cookieParser());

  // CSRF protection (double-submit cookie pattern)
  // Session-based API routes are protected via SameSite=lax + httpOnly cookie.
  // This middleware provides defense-in-depth for unsafe methods.
  const csrfSafeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
  const csrfSkippedPaths = [
    "/api/contact",
    "/api/public/",
    // Provider webhooks authenticate via their own HMAC signatures, not CSRF tokens.
    "/api/webhooks/",
    "/api/billing/webhook",
    // OAuth token exchange authenticates with client credentials, not cookies.
    "/api/oauth/token",
    // The Rocko Code model bridge authenticates the sandbox with a scoped
    // bearer token instead of a browser session.
    "/api/code/llm/",
  ];
  app.use((req, res, next) => {
    // The Rocko Code model bridge is server-to-server and authenticates with a
    // scoped bearer token. Never touch the session store for it.
    if (req.path.startsWith("/api/code/llm/")) return next();
    // Public reads must stay shareable by the CDN. Minting a CSRF token
    // touches the session and sets a cookie on every response, which defeats
    // edge caching. Unsafe public writes are already exempt from CSRF and
    // authenticate themselves per endpoint.
    if (csrfSafeMethods.has(req.method) && req.path.startsWith("/api/public/")) {
      return next();
    }

    // Generate CSRF token on every request so the cookie is always available
    let csrfSession = (req.session as any).csrfToken;
    const minted = !csrfSession;
    if (minted) {
      csrfSession = randomBytes(24).toString("hex");
      (req.session as any).csrfToken = csrfSession;
    }

    const continueRequest = () => {
      // Sync cookie: set if missing or out of sync with session token
      const csrfCookie = req.cookies?.["XSRF-TOKEN"];
      if (!csrfCookie || csrfCookie !== csrfSession) {
        res.cookie("XSRF-TOKEN", csrfSession, {
          domain: sessionCookieDomain(req),
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          httpOnly: false,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });
      }
      // Skip validation for safe methods and public/anonymous endpoints
      if (csrfSafeMethods.has(req.method)) return next();
      if (csrfSkippedPaths.some(p => req.path.startsWith(p))) return next();
      // Remote MCP clients authenticate with a bearer key, not a browser
      // cookie. Cross-site pages cannot attach these custom headers, so CSRF
      // tokens do not apply to them.
      const authorization = req.headers.authorization;
      if (
        (typeof authorization === "string" &&
          authorization.toLowerCase().startsWith("bearer ")) ||
        typeof req.headers["x-api-key"] === "string"
      ) {
        return next();
      }
      // Validate against the token stored in the session. The session is the
      // authoritative secret; also requiring the XSRF cookie to match makes a
      // duplicated/stale browser cookie (old host-only plus new domain-scoped
      // copy) block every write even though the header is correct.
      const headerToken = req.headers["x-csrf-token"] as string;
      if (!headerToken || !csrfSession || headerToken !== csrfSession) {
        return res.status(403).json({ message: "Invalid CSRF token" });
      }
      next();
    };

    // Persist the session before the token cookie reaches the client. Without
    // this a fast follow-up request can read a session row that has not been
    // written yet, mint a different token, and reject the request.
    if (minted) {
      req.session.save(() => continueRequest());
      return;
    }
    continueRequest();
  });

  /** Safe bootstrap endpoint for clients that do not have the XSRF cookie yet. */
  app.get("/api/csrf", (req, res) => {
    res.set("Cache-Control", "private, no-store");
    return res.json({ token: (req.session as { csrfToken?: string }).csrfToken ?? null });
  });

  // Resolve the session's user id into req.user for every request. Suspended
  // or deleted accounts are treated as signed out immediately.
  app.use(attachSessionUser);

  // Remote MCP clients authenticate with an API key instead of a browser
  // session. The key only fills req.user when there is no session user.
  app.use(attachApiKeyUser);

  // Same for the community member identity, which is separate
  // from the product user and can coexist in one browser session.
  app.use(attachSessionSubscriber);

  // Helmet security headers
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));

  // Custom CSP and additional headers
  app.use((_req, res, next) => {
    const isDev = process.env.NODE_ENV !== "production";
    const cdnSrc = "https://unpkg.com https://cdn.tailwindcss.com https://fonts.googleapis.com https://fonts.gstatic.com https://cdn.jsdelivr.net";
    const scriptSrc = isDev
      ? `'self' 'unsafe-inline' 'unsafe-eval' ${cdnSrc} https://datafa.st https://9fa523f4-b7f0-4769-942e-e2ebf496995e-00-3mhvr91md9y73.picard.replit.dev https://replit-cdn.com https://replit.com`
      : `'self' ${cdnSrc} https://datafa.st`;
    const styleSrc = isDev
      ? `'self' 'unsafe-inline' ${cdnSrc}`
      : `'self' 'unsafe-inline' ${cdnSrc}`;
    res.setHeader("Content-Security-Policy",
      `default-src 'self'; ` +
      `script-src ${scriptSrc} 'wasm-unsafe-eval'; ` +
      `worker-src 'self' blob:; ` +
      `style-src ${styleSrc}; ` +
      `font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net data:; ` +
      `img-src 'self' data: blob: https:; ` +
      `connect-src 'self' https: ws: wss:; ` +
      `frame-src 'self' https:${isDev ? " http://localhost:* http://127.0.0.1:* http://*.localhost:*" : ""}; ` +
      `manifest-src 'self'${isDev ? " https://replit.com" : ""}; ` +
      `object-src 'none'`
    );
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    // Authenticated API responses must never be reused from a browser or edge
    // cache: a workspace or domain created on another device has to appear on
    // the next read. Public routes opt back into caching explicitly below.
    if (_req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  return { app, httpServer };
}

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

export async function startServer(app: Express, httpServer: Server) {
  // Production must be migrated before it serves traffic. Fail fast on a
  // drifted database instead of silently running DDL or querying missing
  // columns. Dev/test keeps using the runtime guards.
  if (process.env.NODE_ENV === "production" && process.env.SKIP_SCHEMA_CHECK !== "1") {
    try {
      await assertSchemaCurrent();
      log("Database schema version verified");
    } catch (e) {
      // A missing/behind schema_versions row must not crash the service: the
      // platform may have synced the real tables without copying the version
      // rows. Log loudly and serve; the affected queries fail on their own.
      console.warn(
        `[schema] ${e instanceof Error ? e.message : String(e)} — starting anyway. Run \`npm run db:migrate\` to reconcile.`,
      );
    }
  }

  await registerRoutes(httpServer, app);

  // Durable background work: email sends, routines and future jobs.
  registerEmailJobHandlers();
  registerRoutineJobHandlers();
  startJobWorker();
  startDashboardWorker();

  // Startup health checks (non-fatal — log warnings only)
  try {
    await db.execute(sql`SELECT 1`);
    await expireStaleRuns();
    log("Database connection verified");
  } catch (e) {
    console.error("[startup] Database unreachable — check DATABASE_URL:", e);
  }

  // Env-driven platform admin: makes ADMIN_EMAIL/ADMIN_PASSWORD the credential
  // of record on boot without touching an admin provisioned for a different
  // email. Login still requires the emailed staff code.
  try {
    const adminBootstrap = await ensurePlatformAdminFromEnv();
    if (adminBootstrap === "created" || adminBootstrap === "updated") {
      log("Platform admin credential synced from ADMIN_EMAIL/ADMIN_PASSWORD");
    } else if (adminBootstrap === "email-mismatch") {
      console.warn(
        "[startup] ADMIN_EMAIL does not match the provisioned platform admin — run `npm run admin:password` to rotate intentionally.",
      );
    } else if (adminBootstrap === "invalid") {
      console.warn(
        "[startup] ADMIN_EMAIL/ADMIN_PASSWORD ignored — set a valid email and a password of at least 12 characters.",
      );
    }
  } catch (e) {
    console.error("[startup] Platform admin sync failed:", e);
  }

  if (process.env.NODE_ENV === "production") {
    if (!process.env.RESEND_API_KEY) {
      console.error(
        "[startup] RESEND_API_KEY is not set — verification, reset and member welcome emails cannot be delivered.",
      );
    }
    if (!process.env.PUBLIC_URL) {
      console.error("[startup] PUBLIC_URL is not set — emailed links will use the request host.");
    }
  }

  // Runtime schema guards are dev/test only. In production these are no-ops
  // and the schema must already be current (see the check above).
  void ensureCommunitySchema()
    .then(() => log("Public page schemas ready"))
    .catch((err) => console.error("[startup] Public page schema warm-up failed:", err));

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    // Never surface internal error text on 5xx — those messages can leak
    // stack details or SQL. 4xx messages are deliberate and safe to return.
    // `publicMessage` is the escape hatch for 5xx errors that carry a
    // deliberate, non-sensitive message (e.g. a misconfigured storage bucket).
    const message =
      status >= 500
        ? err.publicMessage || "Internal Server Error"
        : err.message || "Request failed";

    if (status >= 500) captureServerError(err, req, res);
    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  if (process.env.SERVE_STATIC === "false") {
    // API-only mode (Cloudflare Pages serves the client): no Vite middleware
    // and no static fallback, so a server-only build does not need dist/public.
    log("Static file serving disabled (SERVE_STATIC=false)");
  } else if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    try {
      const { setupVite } = await import("./vite");
      await setupVite(httpServer, app);
    } catch (err) {
      log(`Vite not available (${err instanceof Error ? err.message : err}), serving static files instead`);
      serveStatic(app);
    }
  }

  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      // Never share the port between concurrent dev servers: with reusePort
      // the kernel load-balances requests across them, and a stale instance
      // (or a race over Vite's optimizer cache) serves a blank page. In
      // production the platform may genuinely run several instances.
      reusePort: process.env.NODE_ENV === "production",
    },
    () => {
      log(`serving on port ${port}`);

      (async () => {
        // SLA checker removed
      })();
    },
  );
}

// Start the server (Railway / local development)
{
  const { app, httpServer } = createApp();
  startServer(app, httpServer).catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

async function shutdown(signal: string) {
  log(`Received ${signal}, shutting down...`);
  await Promise.allSettled([pool.end(), sessionPool.end()]);
  log("Shutdown complete");
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
