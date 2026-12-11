import type { PostHogConfig } from "posthog-js";

export const posthogProjectToken =
  import.meta.env.VITE_POSTHOG_PROJECT_TOKEN?.trim() ?? "";

export const posthogEnabled = posthogProjectToken.length > 0;

export const posthogOptions = {
  api_host:
    import.meta.env.VITE_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
  defaults: "2026-08-30",
  autocapture: false,
  capture_pageview: false,
  capture_pageleave: true,
  person_profiles: "identified_only",
  disable_session_recording: true,
  enable_heatmaps: false,
  respect_dnt: true,
} satisfies Partial<PostHogConfig>;

export function analyticsUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}
