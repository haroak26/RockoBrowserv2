import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  FeedbackWidget,
  type FeedbackSubmission,
} from "@/components/community/feedback-widget";
import {
  defaultWidgetConfig,
  emptyWidgetContent,
  normalizeWidgetCommunityInfo,
  normalizeWidgetConfig,
  normalizeWidgetContent,
  normalizeWidgetJoinWaitlists,
  type WidgetCommunityInfo,
  type WidgetConfig,
  type WidgetContent,
  type WidgetJoinWaitlist,
} from "@shared/widget";
import widgetCss from "./widget.css?inline";

/**
 * Embeddable widget entry point.
 *
 * Customers paste a snippet like:
 *
 *   <script src="https://askrocko.com/widget.js" data-widget-key="wk_…" async></script>
 *
 * The script mounts the real FeedbackWidget into a shadow root anchored to a
 * corner of the host page, so the host page's CSS can never touch it and the
 * widget's own styles never leak out. It fetches its settings from the public
 * widget API, and the first time a visitor opens the panel it beacons the
 * server, which marks the widget as connected for the owner.
 */

type PublicWidgetConfig = {
  key: string;
  status: "pending" | "connected";
  config: WidgetConfig;
  communityUrl: string;
  community?: unknown;
  content?: unknown;
  joinWaitlists?: unknown;
};

declare global {
  interface Window {
    __waitimoWidgetLoaded?: boolean;
  }
}

/** Captured synchronously, `document.currentScript` is only valid right now. */
const script = document.currentScript as HTMLScriptElement | null;

function readEmbedKey(): string {
  const fromCurrent = script?.dataset.widgetKey?.trim();
  if (fromCurrent) return fromCurrent;
  const tag = document.querySelector<HTMLScriptElement>("script[data-widget-key]");
  return tag?.dataset.widgetKey?.trim() ?? "";
}

function readApiOrigin(): string {
  const override = script?.dataset.apiOrigin?.trim();
  if (override) return override.replace(/\/+$/, "");
  if (script?.src) {
    try {
      return new URL(script.src, window.location.href).origin;
    } catch {
      /* fall through to the page origin */
    }
  }
  return window.location.origin;
}

const embedKey = readEmbedKey();
const apiOrigin = readApiOrigin();

async function beacon(path: string, body?: unknown): Promise<void> {
  try {
    await fetch(`${apiOrigin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      keepalive: true,
    });
  } catch {
    // The host page must never see an embed error surface.
  }
}

function WidgetEmbed({
  embedKey,
  apiOrigin,
  config,
  communityUrl,
  community,
  content,
  joinWaitlists,
}: {
  embedKey: string;
  apiOrigin: string;
  config: WidgetConfig;
  communityUrl: string;
  community: WidgetCommunityInfo | null;
  content: WidgetContent;
  joinWaitlists: WidgetJoinWaitlist[];
}) {
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    // Every open counts; the server flips the widget to connected on the first.
    if (next) {
      void beacon(`/api/public/widgets/${encodeURIComponent(embedKey)}/open`);
    }
  };

  const handleSubmit = async (submission: FeedbackSubmission) => {
    try {
      const res = await fetch(
        `${apiOrigin}/api/public/widgets/${encodeURIComponent(embedKey)}/submissions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stack: submission.stack,
            title: submission.title,
            message: submission.message,
            anonymous: submission.anonymous,
            ...(submission.authToken ? { authToken: submission.authToken } : {}),
          }),
        },
      );
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { postId?: string } | null;
        return { ok: true as const, postId: data?.postId ?? undefined };
      }
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      return {
        ok: false as const,
        status: res.status,
        message: data?.message || 'Could not send that. Please try again.',
      };
    } catch {
      return {
        ok: false as const,
        status: 0,
        message: 'Could not reach the widget. Please try again.',
      };
    }
  };

  return (
    <FeedbackWidget
      title={config.title}
      subtitle={config.subtitle}
      placeholder={config.placeholder}
      accentColor={config.accentColor}
      launcherMode={config.launcherMode}
      launcherIcon={config.launcherIcon}
      hideBranding={config.hideBranding}
      communityUrl={communityUrl}
      community={community}
      content={content}
      joinWaitlists={joinWaitlists}
      joinApiBase={apiOrigin}
      widgetKey={embedKey}
      open={open}
      onOpenChange={handleOpenChange}
      onSubmit={handleSubmit}
      className={config.position === "left" ? "items-start" : undefined}
    />
  );
}

/**
 * The Inter stylesheet ships as a scoped `<link>` instead of an `@import` in
 * widget.css: constructed stylesheets drop `@import` rules, and the light DOM
 * must stay untouched. If the host page's CSP blocks it the widget simply
 * falls back to the system UI font.
 */
const FONT_STYLESHEET_URL =
  "https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&display=swap";

/**
 * Injects the widget stylesheet into the shadow root. To the host page's
 * Content Security Policy a `<style>` element is an inline style: sites that
 * send `style-src` without 'unsafe-inline' refuse it, leaving the widget as
 * bare HTML with default-sized type and a layout that jumps on every view
 * change. Constructable stylesheets are not subject to style-src, so adopt
 * one whenever the engine supports it and keep the element as the fallback.
 */
function applyShadowStyles(shadow: ShadowRoot) {
  let injected = false;
  try {
    if (
      typeof CSSStyleSheet === "function" &&
      "replaceSync" in CSSStyleSheet.prototype &&
      "adoptedStyleSheets" in shadow
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(widgetCss);
      shadow.adoptedStyleSheets = [sheet];
      injected = true;
    }
  } catch {
    // Fall through to the classic <style> element.
  }
  if (!injected) {
    const baseStyle = document.createElement("style");
    baseStyle.textContent = widgetCss;
    shadow.appendChild(baseStyle);
  }

  /* The webfont is a progressive enhancement: sites that refuse it keep the
     system UI fallback already listed after Inter in the font stack. */
  const fontLink = document.createElement("link");
  fontLink.rel = "stylesheet";
  fontLink.href = FONT_STYLESHEET_URL;
  shadow.appendChild(fontLink);
}

/**
 * Root-relative asset URLs (the brand mark and lockup) resolve against the
 * host page's origin inside a shadow root, where they 404. Point them back at
 * the app origin as soon as they appear.
 */
function observeAssets(shadow: ShadowRoot, origin: string) {
  const fix = () => {
    shadow.querySelectorAll<HTMLImageElement>('img[src^="/"]').forEach((img) => {
      const src = img.getAttribute("src");
      if (src) img.setAttribute("src", `${origin}${src}`);
    });
  };
  fix();
  new MutationObserver(fix).observe(shadow, { childList: true, subtree: true });
}

function mount() {
  if (!embedKey) {
    console.warn("[waitimo] widget script is missing data-widget-key");
    return;
  }
  if (!document.body) return;

  const host = document.createElement("div");
  host.setAttribute("data-waitimo-widget", embedKey);
  host.style.position = "fixed";
  host.style.zIndex = "2147483000";
  host.style.bottom = "20px";
  host.style.right = "20px";
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  applyShadowStyles(shadow);

  const mountPoint = document.createElement("div");
  shadow.appendChild(mountPoint);

  const root = createRoot(mountPoint);

  let config = defaultWidgetConfig();
  let communityUrl = apiOrigin;
  let content = emptyWidgetContent();
  let community: WidgetCommunityInfo | null = null;
  let joinWaitlists: WidgetJoinWaitlist[] = [];

  const render = () => {
    const onLeft = config.position === "left";
    host.style.left = onLeft ? "20px" : "auto";
    host.style.right = onLeft ? "auto" : "20px";
    root.render(
      <WidgetEmbed
        embedKey={embedKey}
        apiOrigin={apiOrigin}
        config={config}
        communityUrl={communityUrl}
        community={community}
        content={content}
        joinWaitlists={joinWaitlists}
      />,
    );
  };

  observeAssets(shadow, apiOrigin);

  /* Fetch the owner's settings before the first paint: rendering straight
     away would show the default brand colour and copy, then swap them for
     the saved ones, the brand-to-accent flash customers keep reporting.
     `no-store` guarantees a settings change is live on the next page load. */
  const loadConfig = async () => {
    try {
      const res = await fetch(
        `${apiOrigin}/api/public/widgets/${encodeURIComponent(embedKey)}/config`,
        { cache: "no-store", headers: { Accept: "application/json" } },
      );
      if (!res.ok) return;
      const data = (await res.json()) as PublicWidgetConfig;
      config = normalizeWidgetConfig(data.config);
      content = normalizeWidgetContent(data.content);
      community = normalizeWidgetCommunityInfo(data.community);
      joinWaitlists = normalizeWidgetJoinWaitlists(data.joinWaitlists);
      if (typeof data.communityUrl === "string" && data.communityUrl) {
        communityUrl = data.communityUrl;
      }
    } catch {
      // Keep the default settings; the widget still works.
    }
  };

  void (async () => {
    /* A slow or hanging config request must never leave the host page without
       a launcher: paint the defaults after a beat, then paint again with the
       saved settings the moment they land. */
    const fallback = window.setTimeout(render, 1500);
    await loadConfig();
    window.clearTimeout(fallback);
    render();
  })();
}

if (!window.__waitimoWidgetLoaded) {
  window.__waitimoWidgetLoaded = true;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }
}
