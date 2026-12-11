import * as Sentry from "@sentry/node";
import { randomUUID } from "crypto";
import type { NextFunction, Request, Response } from "express";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const SLOW_QUERY_DEFAULT_MS = 500;

let initialized = false;

/**
 * Initialize Sentry once, before the HTTP server starts. No-op without a DSN,
 * so local development and tests never need Sentry credentials.
 */
export function initServerObservability(): void {
  if (initialized) return;
  initialized = true;

  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return;

  const configuredRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? "0");
  const tracesSampleRate = Number.isFinite(configuredRate)
    ? Math.min(Math.max(configuredRate, 0), 1)
    : 0;

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? "development",
    release:
      process.env.SENTRY_RELEASE?.trim() ||
      process.env.RELEASE_VERSION?.trim() ||
      undefined,
    tracesSampleRate,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    beforeSend(event) {
      // Structured request logs never carry these; scrub them from Sentry too
      // so a future integration cannot leak a token or a session cookie.
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        if (event.request.headers) {
          for (const header of [
            "authorization",
            "cookie",
            "x-api-key",
            "x-csrf-token",
          ]) {
            delete event.request.headers[header];
          }
        }
      }
      return event;
    },
  });
}

/**
 * Accept an upstream request ID when it is safe, otherwise mint one. The ID is
 * set on the response before any handler can fail, and is exposed on
 * `res.locals.requestId` for logs and error reports.
 */
export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const inbound = req.get(REQUEST_ID_HEADER);
  const requestId =
    inbound && REQUEST_ID_PATTERN.test(inbound) ? inbound : randomUUID();
  res.locals.requestId = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);
  next();
}

/**
 * One structured JSON line per API request: request ID, method, route (never
 * the query string), status and duration. Bodies, cookies and headers are
 * deliberately excluded.
 */
export function requestLogMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    if (!req.path.startsWith("/api")) return;
    const durationMs =
      Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    console.log(
      JSON.stringify({
        level: res.statusCode >= 500 ? "error" : "info",
        msg: "request",
        requestId: res.locals.requestId,
        method: req.method,
        route: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
      }),
    );
  });

  next();
}

/** Report a 5xx to Sentry with the request ID attached. 4xx stays local. */
export function captureServerError(
  error: unknown,
  req: Request,
  res: Response,
): void {
  Sentry.captureException(error, {
    tags: {
      request_id: String(res.locals.requestId ?? "unknown"),
      route: req.path,
      method: req.method,
    },
  });
}

/**
 * Wrap the shared pool so queries slower than `SLOW_QUERY_LOG_MS` (default
 * 500ms) emit one JSON warning. Only the statement shape is logged — never
 * parameters or result rows.
 */
export function installSlowQueryLogging(pool: {
  query: (...args: any[]) => any;
}): void {
  const target = pool as { __waitimoSlowQueryLogging?: boolean };
  if (target.__waitimoSlowQueryLogging) return;
  target.__waitimoSlowQueryLogging = true;

  const configuredThreshold = Number(process.env.SLOW_QUERY_LOG_MS ?? "");
  const thresholdMs =
    Number.isFinite(configuredThreshold) && configuredThreshold > 0
      ? configuredThreshold
      : SLOW_QUERY_DEFAULT_MS;

  const originalQuery = pool.query.bind(pool);

  const record = (startedAt: bigint, failed: boolean) => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    if (durationMs < thresholdMs) return;
    console.warn(
      JSON.stringify({
        level: "warn",
        msg: "slow_query",
        durationMs: Math.round(durationMs),
        failed,
      }),
    );
  };

  (pool as any).query = (...args: any[]) => {
    const startedAt = process.hrtime.bigint();
    let result: any;
    try {
      result = originalQuery(...args);
    } catch (error) {
      record(startedAt, true);
      throw error;
    }
    if (result && typeof result.then === "function") {
      return result.then(
        (value: unknown) => {
          record(startedAt, false);
          return value;
        },
        (error: unknown) => {
          record(startedAt, true);
          throw error;
        },
      );
    }
    record(startedAt, false);
    return result;
  };
}
