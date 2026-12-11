import { useEffect } from "react";
import { useLocation } from "wouter";
import { isStackHost } from "@/lib/stack-url";

const LEGACY_STACK_PATH = /^\/(?:launchboard|waitline)(?:\/|$)/;

const ICON_SETS = {
  waitimo: {
    svg: "/favicon.svg?v=18",
    ico: "/favicon.ico?v=18",
    16: "/favicon-16.png?v=18",
    32: "/favicon-32.png?v=18",
    48: "/favicon-48.png?v=18",
    64: "/favicon.png?v=18",
    apple: "/apple-touch-icon.png?v=18",
    theme: "#2E933C",
    tile: "/mstile-150x150.png?v=18",
  },
  stack: {
    svg: "/stack-favicon.svg?v=3",
    ico: "/stack-favicon.ico?v=3",
    16: "/stack-favicon-16.png?v=3",
    32: "/stack-favicon-32.png?v=3",
    48: "/stack-favicon-48.png?v=3",
    64: "/stack-favicon.png?v=3",
    apple: "/stack-apple-touch-icon.png?v=3",
    theme: "#2E933C",
    tile: "/stack-mstile-150x150.png?v=3",
  },
} as const;

function iconHref(link: HTMLLinkElement, brand: keyof typeof ICON_SETS): string {
  const icons = ICON_SETS[brand];
  const rel = link.rel.toLowerCase();
  if (rel.includes("apple-touch-icon")) return icons.apple;
  if (rel.includes("mask-icon") || link.type === "image/svg+xml") return icons.svg;
  if (link.href.includes(".ico")) return icons.ico;
  const sizes = link.getAttribute("sizes") ?? "";
  if (sizes.includes("16")) return icons[16];
  if (sizes.includes("32")) return icons[32];
  if (sizes.includes("48")) return icons[48];
  if (sizes.includes("64")) return icons[64];
  return icons.svg;
}

/** Keep the favicon and browser chrome in sync with the current product. */
export function StackBranding() {
  const [location] = useLocation();
  const onStack =
    isStackHost() ||
    location === "/devbase" ||
    location.startsWith("/devbase/") ||
    location === "/stack" ||
    location.startsWith("/stack/") ||
    LEGACY_STACK_PATH.test(location);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const brand = onStack ? "stack" : "waitimo";
    const icons = ICON_SETS[brand];

    for (const link of document.querySelectorAll<HTMLLinkElement>(
      'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="mask-icon"]',
    )) {
      link.setAttribute("href", iconHref(link, brand));
    }

    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (manifest) {
      manifest.href = onStack ? "/stack-site.webmanifest" : "/site.webmanifest";
    }
    for (const meta of document.querySelectorAll<HTMLMetaElement>(
      'meta[name="theme-color"], meta[name="msapplication-TileColor"], meta[name="msapplication-TileImage"], meta[name="application-name"], meta[name="apple-mobile-web-app-title"]',
    )) {
      if (meta.name === "application-name" || meta.name === "apple-mobile-web-app-title") {
        meta.setAttribute("content", onStack ? "WaitBase" : "Rocko");
        continue;
      }
      meta.setAttribute(
        "content",
        meta.name === "msapplication-TileImage" ? icons.tile : icons.theme,
      );
    }
  }, [onStack]);

  return null;
}
