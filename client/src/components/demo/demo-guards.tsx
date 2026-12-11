/* ─────────────────────────────────────────────────────────────────────────
   Landing-page demo guards.

   Two layers keep the demo read-only without it looking broken:
   1. A fetch guard serves demo GETs from fixtures and silently rejects
      writes (except public auth/marketing endpoints, which keep working).
   2. An interaction guard stops clicks on form controls, switches and
      submit buttons before they can mutate anything. Harmless controls
      (navigation, filters, dropdowns) still work.
   ───────────────────────────────────────────────────────────────────────── */

import { useEffect, useRef } from 'react';
import { DEMO_PROJECT_ID, demoResponseFor } from './demo-data';

/** Real endpoints the marketing shell may use while the demo is mounted. */
const PASSTHROUGH_WRITE_PREFIXES = [
  // Covers /api/auth/v2/* (signup, login, challenges, logout, reset).
  '/api/auth/',
  '/api/contact',
  '/api/newsletter',
  '/api/invite/',
];

/** Background polls owned by the marketing layout, not the demo. */
const PASSTHROUGH_READ_PREFIXES = ['/api/system/status', '/api/me', '/api/config'];

function requestPath(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    try {
      return new URL(input, window.location.origin).pathname;
    } catch {
      return input;
    }
  }
  if (input instanceof URL) return input.pathname;
  try {
    return new URL(input.url).pathname;
  } catch {
    return '';
  }
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof input === 'object' && input !== null && 'method' in input) {
    return String((input as Request).method || 'GET').toUpperCase();
  }
  return 'GET';
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Intercepts `/api/*` traffic while the demo is on screen.
 * Returns an uninstall function that restores the previous fetch.
 */
export function installDemoFetchGuard({
  onStageChange,
}: {
  onStageChange?: (stage: 'collect' | 'live') => void;
} = {}): () => void {
  const previous = window.fetch;

  const guard = function demoFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const path = requestPath(input);
    // React can leave the demo mounted for a tick after navigation. Never let
    // its fixtures answer an app request while the URL has already left the
    // landing page.
    if (window.location.pathname !== '/' || !path.startsWith('/api/')) {
      return previous.call(window, input, init);
    }

    const method = requestMethod(input, init);
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(method);

    if (isWrite) {
      // The Collect/Live switch is part of the demo, not a real workspace
      // mutation: apply it locally and keep the optimistic UI. The app's CSRF
      // wrapper passes a Request (not init.body), so read the body from either.
      if (onStageChange && path === `/api/projects/${DEMO_PROJECT_ID}/stage`) {
        const rawBody = init?.body
          ? Promise.resolve(String(init.body))
          : input instanceof Request
            ? input.clone().text()
            : Promise.resolve('');

        return rawBody.then((raw) => {
          try {
            const parsed = JSON.parse(raw) as { stage?: unknown };
            if (parsed.stage === 'collect' || parsed.stage === 'live') {
              onStageChange(parsed.stage);
              return jsonResponse({ ok: true }, 200);
            }
          } catch {
            // Fall through to the normal write rejection.
          }
          return jsonResponse({ message: '' }, 403);
        });
      }

      if (PASSTHROUGH_WRITE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
        return previous.call(window, input, init);
      }
      return Promise.resolve(jsonResponse({ message: '' }, 403));
    }

    if (PASSTHROUGH_READ_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return previous.call(window, input, init);
    }

    const body = demoResponseFor(path);
    if (body !== undefined) {
      return Promise.resolve(jsonResponse(body, 200));
    }

    return previous.call(window, input, init);
  } as typeof window.fetch;

  window.fetch = guard;
  return () => {
    if (window.fetch === guard) window.fetch = previous;
  };
}

const FORM_CONTROLS =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const TOGGLES = '[role="switch"], [role="checkbox"], [role="radio"]';

/** Buttons that would create, update or remove data. */
const WRITE_VERBS =
  /^(save|delete|remove|invite|connect|disconnect|add|create|update|submit|confirm|apply|generate|regenerate|sync|send|run|resume|pause|enable|disable|start|stop|revoke|reset|change)\b/i;

/**
 * Blocks write-triggering interactions inside the demo page area while
 * letting navigation, filters and dropdowns behave normally.
 */
export function DemoInteractionGuard({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(FORM_CONTROLS) ||
        target.closest(TOGGLES) ||
        target.closest('button[type="submit"]') ||
        target.closest('form button')
      ) {
        block(event);
        return;
      }
      const button = target.closest('button, [role="button"]');
      if (button) {
        const label = (
          button.getAttribute('aria-label') ??
          button.textContent ??
          ''
        ).trim();
        if (WRITE_VERBS.test(label)) block(event);
      }
    };

    const onBeforeInput = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(FORM_CONTROLS)) {
        block(event);
      }
    };

    node.addEventListener('submit', block, true);
    node.addEventListener('click', onClick, true);
    node.addEventListener('beforeinput', onBeforeInput, true);
    return () => {
      node.removeEventListener('submit', block, true);
      node.removeEventListener('click', onClick, true);
      node.removeEventListener('beforeinput', onBeforeInput, true);
    };
  }, []);

  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}
