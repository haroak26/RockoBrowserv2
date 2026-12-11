import * as Sentry from "@sentry/react";

let initialized = false;

/** Initialize the browser reporter once. No-op without VITE_SENTRY_DSN. */
export function initClientObservability(): void {
  if (initialized) return;
  initialized = true;

  const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();
  if (!dsn) return;

  const configuredRate = Number(
    import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? "0",
  );
  const tracesSampleRate = Number.isFinite(configuredRate)
    ? Math.min(Math.max(configuredRate, 0), 1)
    : 0;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE?.trim() || undefined,
    tracesSampleRate,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    beforeSend(event) {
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

export function captureClientException(error: unknown): void {
  Sentry.captureException(error);
}
