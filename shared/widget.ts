/**
 * Widget configuration shared by the widget dashboard page, the owner API and
 * the public embed script. Everything here maps to a control on the widget
 * page, and the embed renders all of it, the same contract the community
 * config uses.
 */

import { DEFAULT_BRAND_COLOR, normalizeHexColor } from "./color";

export const WIDGET_POSITIONS = ["right", "left"] as const;
export type WidgetPosition = (typeof WIDGET_POSITIONS)[number];

export const WIDGET_LAUNCHER_MODES = ["icon", "logo"] as const;
export type WidgetLauncherMode = (typeof WIDGET_LAUNCHER_MODES)[number];

/** Preset marks the owner can put on the launcher when not using their logo. */
export const WIDGET_LAUNCHER_ICON_KEYS = [
  "chat",
  "message",
  "comment",
  "idea",
  "sparkle",
  "help",
  "heart",
  "support",
] as const;
export type WidgetLauncherIcon = (typeof WIDGET_LAUNCHER_ICON_KEYS)[number];

export const WIDGET_LAUNCHER_ICON_LABELS: Record<WidgetLauncherIcon, string> = {
  chat: "Chat",
  message: "Message",
  comment: "Comment",
  idea: "Idea",
  sparkle: "Sparkle",
  help: "Help",
  heart: "Heart",
  support: "Support",
};

export const WIDGET_TITLE_MAX = 60;
export const WIDGET_SUBTITLE_MAX = 120;
export const WIDGET_PLACEHOLDER_MAX = 120;

/** Most waitlists one widget can offer in its Join tab. */
export const WIDGET_JOIN_MAX_WAITLISTS = 5;

export const WIDGET_DEFAULT_TITLE = "Share feedback";
export const WIDGET_DEFAULT_SUBTITLE = "Tell us what’s working and what isn’t.";
export const WIDGET_DEFAULT_PLACEHOLDER = "Ideas, bugs and rough thoughts all welcome…";
export const WIDGET_DEFAULT_ACCENT = DEFAULT_BRAND_COLOR;

export type WidgetConfig = {
  /** Panel heading. */
  title: string;
  /** One-line description under the heading. */
  subtitle: string;
  /** Composer placeholder text. */
  placeholder: string;
  /** Button/brand colour override; null follows the workspace brand (black by default). */
  accentColor: string | null;
  /** Corner the launcher is anchored to on the host page. */
  position: WidgetPosition;
  /** Draw the launcher with the workspace logo or a preset icon. */
  launcherMode: WidgetLauncherMode;
  /** Preset icon key used when `launcherMode` is `icon`. */
  launcherIcon: WidgetLauncherIcon;
  /** Paid plans remove the Rocko lockup from the panel. */
  hideBranding: boolean;
  /** Show the Join tab so visitors can subscribe to a waitlist. */
  joinEnabled: boolean;
  /** Waitlists offered in the Join tab, in the owner's order. */
  joinWaitlistIds: string[];
};

export type WidgetJoinField = {
  key: string;
  label: string;
  type: "text" | "email" | "url" | "select" | "longtext";
  required: boolean;
  placeholder?: string;
  options?: string[];
};

export type WidgetJoinWaitlist = {
  id: string;
  name: string;
  slug: string;
  /** Workspace slug, used to build the canonical join URL. */
  workspaceSlug: string;
  status: "draft" | "published" | "paused";
  fields: WidgetJoinField[];
  subscriberCount: number;
  acceptingSignups: boolean;
};

export type WidgetChangelogEntry = {
  id: string;
  date: string;
  tag: string;
  title: string;
  body: string;
};

export type WidgetRoadmapEntry = {
  id: string;
  title: string;
  body: string;
  tag: string;
  stage: "planned" | "in_progress" | "complete";
};

export type WidgetCommunityPost = {
  id: string;
  title: string;
  body: string;
  author: string;
  tag: string;
  votes: number;
  createdAt: string;
  comments?: number;
};

/** Real community content the embed renders in its content tabs. */
export type WidgetContent = {
  posts: WidgetCommunityPost[];
  changelog: WidgetChangelogEntry[];
  roadmap: WidgetRoadmapEntry[];
};

export function emptyWidgetContent(): WidgetContent {
  return { posts: [], changelog: [], roadmap: [] };
}

/**
 * The community behind the widget. The embed uses this for sign-in: members
 * are recognised from their existing community session, and new ones sign in
 * inside the widget unless the owner has enabled guest posting.
 */
export type WidgetCommunityInfo = {
  slug: string;
  name: string;
  /** The project's product name, shown as the widget's brand. */
  projectName: string;
  /** The owner's uploaded brand logo, when one exists. */
  logoUrl: string | null;
  /** Public community page. */
  url: string;
  /** Member sign-in page, for magic links and password recovery. */
  signInUrl: string;
  /** Signed-out visitors may post without an account. */
  guestPosting: boolean;
  /** The owner has left the community feed open for posts. */
  membersCanPost: boolean;
  /** Members may hide their name on a post. */
  anonymousPosting: boolean;
};

/**
 * Make a stored asset path absolute for the widget, which runs on the
 * customer's origin. Root-relative uploads like `/api/objects/...` would
 * otherwise resolve against the customer's site instead of Rocko.
 */
export function absoluteWidgetAssetUrl(
  value: string | null | undefined,
  base: string,
): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (/^(?:https?:|data:|blob:)/i.test(raw)) return raw;
  if (raw.startsWith("//")) return `https:${raw}`;
  const origin = base.trim().replace(/\/+$/, "");
  if (!origin) return raw;
  return `${origin}${raw.startsWith("/") ? "" : "/"}${raw}`;
}

export function normalizeWidgetCommunityInfo(raw: unknown): WidgetCommunityInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Partial<WidgetCommunityInfo>;
  if (typeof source.slug !== "string" || !source.slug.trim()) return null;
  return {
    slug: source.slug.trim(),
    name:
      typeof source.name === "string" && source.name.trim()
        ? source.name.trim()
        : source.slug.trim(),
    projectName:
      typeof source.projectName === "string" && source.projectName.trim()
        ? source.projectName.trim()
        : typeof source.name === "string" && source.name.trim()
          ? source.name.trim()
          : source.slug.trim(),
    logoUrl:
      typeof source.logoUrl === "string" && source.logoUrl.trim()
        ? source.logoUrl.trim()
        : null,
    url: typeof source.url === "string" ? source.url : "",
    signInUrl: typeof source.signInUrl === "string" ? source.signInUrl : "",
    guestPosting: source.guestPosting === true,
    membersCanPost: source.membersCanPost !== false,
    anonymousPosting: source.anonymousPosting === true,
  };
}

/** A signed-in community member as the embed sees them. */
export type WidgetMember = {
  name: string;
  email: string;
  avatarUrl: string | null;
};

export function normalizeWidgetMember(raw: unknown): WidgetMember | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Partial<WidgetMember>;
  if (typeof source.email !== "string" || !source.email.trim()) return null;
  return {
    name:
      typeof source.name === "string" && source.name.trim()
        ? source.name.trim()
        : source.email.split("@")[0],
    email: source.email.trim(),
    avatarUrl: typeof source.avatarUrl === "string" ? source.avatarUrl : null,
  };
}

function normalizeJoinField(raw: unknown): WidgetJoinField | null {
  const source = (raw ?? {}) as Partial<WidgetJoinField>;
  if (typeof source.key !== "string" || !source.key.trim()) return null;
  const types = ["text", "email", "url", "select", "longtext"] as const;
  return {
    key: source.key.trim().slice(0, 40),
    label: typeof source.label === "string" && source.label.trim()
      ? source.label.trim().slice(0, 80)
      : source.key.trim().slice(0, 80),
    type: (types as readonly string[]).includes(source.type as string)
      ? (source.type as WidgetJoinField["type"])
      : "text",
    required: source.required === true,
    ...(typeof source.placeholder === "string" && source.placeholder.trim()
      ? { placeholder: source.placeholder.trim().slice(0, 120) }
      : {}),
    ...(Array.isArray(source.options)
      ? {
          options: source.options
            .filter((option): option is string => typeof option === "string" && option.trim().length > 0)
            .map((option) => option.trim().slice(0, 80))
            .slice(0, 30),
        }
      : {}),
  };
}

export function normalizeWidgetJoinWaitlists(raw: unknown): WidgetJoinWaitlist[] {
  if (!Array.isArray(raw)) return [];
  const statuses = ["draft", "published", "paused"] as const;
  return raw.flatMap((entry) => {
    const source = (entry ?? {}) as Partial<WidgetJoinWaitlist>;
    if (
      typeof source.id !== "string" ||
      !source.id ||
      typeof source.slug !== "string" ||
      !source.slug ||
      typeof source.workspaceSlug !== "string" ||
      !source.workspaceSlug
    ) {
      return [];
    }
    const fields = Array.isArray(source.fields)
      ? source.fields.flatMap((field) => {
          const normalized = normalizeJoinField(field);
          return normalized ? [normalized] : [];
        })
      : [];
    return [{
      id: source.id,
      name: typeof source.name === "string" && source.name.trim() ? source.name.trim() : source.slug,
      slug: source.slug,
      workspaceSlug: source.workspaceSlug,
      status: (statuses as readonly string[]).includes(source.status as string)
        ? (source.status as WidgetJoinWaitlist["status"])
        : "draft",
      fields,
      subscriberCount: Number.isFinite(Number(source.subscriberCount))
        ? Math.max(0, Math.trunc(Number(source.subscriberCount)))
        : 0,
      acceptingSignups: source.acceptingSignups === true,
    }];
  });
}

export function normalizeWidgetContent(raw: unknown): WidgetContent {
  const source = (raw ?? {}) as Partial<WidgetContent>;
  return {
    posts: Array.isArray(source.posts)
      ? source.posts.flatMap((entry) => {
          const post = (entry ?? {}) as Partial<WidgetCommunityPost>;
          if (typeof post.id !== "string" || typeof post.title !== "string") return [];
          return [{
            id: post.id,
            title: post.title,
            body: typeof post.body === "string" ? post.body : "",
            author: typeof post.author === "string" ? post.author : "Member",
            tag: typeof post.tag === "string" ? post.tag : "General",
            votes: Number.isFinite(Number(post.votes)) ? Math.max(0, Math.trunc(Number(post.votes))) : 0,
            createdAt: typeof post.createdAt === "string" ? post.createdAt : "",
          }];
        })
      : [],
    changelog: Array.isArray(source.changelog)
      ? source.changelog.flatMap((entry) => {
          const item = (entry ?? {}) as Partial<WidgetChangelogEntry>;
          if (typeof item.id !== "string" || typeof item.title !== "string") return [];
          return [{
            id: item.id,
            date: typeof item.date === "string" ? item.date : "",
            tag: typeof item.tag === "string" ? item.tag : "New",
            title: item.title,
            body: typeof item.body === "string" ? item.body : "",
          }];
        })
      : [],
    roadmap: Array.isArray(source.roadmap)
      ? source.roadmap.flatMap((entry) => {
          const item = (entry ?? {}) as Partial<WidgetRoadmapEntry>;
          if (typeof item.id !== "string" || typeof item.title !== "string") return [];
          const stages = ["planned", "in_progress", "complete"] as const;
          return [{
            id: item.id,
            title: item.title,
            body: typeof item.body === "string" ? item.body : "",
            tag: typeof item.tag === "string" ? item.tag : "General",
            stage: (stages as readonly string[]).includes(item.stage as string)
              ? (item.stage as WidgetRoadmapEntry["stage"])
              : "planned",
          }];
        })
      : [],
  };
}

function normalizeWidgetJoinWaitlistIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (!id || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= WIDGET_JOIN_MAX_WAITLISTS) break;
  }
  return ids.sort();
}

export function widgetConfigsEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizeWidgetConfig(left)) === JSON.stringify(normalizeWidgetConfig(right));
}

export function defaultWidgetConfig(): WidgetConfig {
  return {
    title: WIDGET_DEFAULT_TITLE,
    subtitle: WIDGET_DEFAULT_SUBTITLE,
    placeholder: WIDGET_DEFAULT_PLACEHOLDER,
    accentColor: null,
    position: "right",
    launcherMode: "icon",
    launcherIcon: "chat",
    hideBranding: false,
    joinEnabled: false,
    joinWaitlistIds: [],
  };
}

/** Normalises a user-entered hex colour to a lowercase six-digit value. */
export const normalizeWidgetHex = normalizeHexColor;

function clampText(raw: unknown, max: number, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.replace(/\s+/g, " ").trim();
  return value ? value.slice(0, max) : fallback;
}

/** Fills missing or malformed config fields so the embed always has a full config. */
export function normalizeWidgetConfig(raw: unknown): WidgetConfig {
  const source = (raw ?? {}) as Partial<WidgetConfig>;
  return {
    title: clampText(source.title, WIDGET_TITLE_MAX, WIDGET_DEFAULT_TITLE),
    subtitle: clampText(source.subtitle, WIDGET_SUBTITLE_MAX, WIDGET_DEFAULT_SUBTITLE),
    placeholder: clampText(source.placeholder, WIDGET_PLACEHOLDER_MAX, WIDGET_DEFAULT_PLACEHOLDER),
    accentColor: normalizeWidgetHex(source.accentColor),
    position: (WIDGET_POSITIONS as readonly string[]).includes(source.position as string)
      ? (source.position as WidgetPosition)
      : "right",
    launcherMode: (WIDGET_LAUNCHER_MODES as readonly string[]).includes(
      source.launcherMode as string,
    )
      ? (source.launcherMode as WidgetLauncherMode)
      : "icon",
    launcherIcon: (WIDGET_LAUNCHER_ICON_KEYS as readonly string[]).includes(
      source.launcherIcon as string,
    )
      ? (source.launcherIcon as WidgetLauncherIcon)
      : "chat",
    hideBranding: source.hideBranding === true,
    joinEnabled: source.joinEnabled === true,
    joinWaitlistIds: normalizeWidgetJoinWaitlistIds(source.joinWaitlistIds),
  };
}

/** The one-line snippet customers paste before `</body>`. */
export function widgetEmbedSnippet(scriptUrl: string, embedKey: string): string {
  return `<script src="${scriptUrl}" data-widget-key="${embedKey}" async></script>`;
}

/**
 * Converts `#rrggbb` to the space-separated HSL triplet the design tokens use
 * (`89 39% 40%`), so an accent override can feed `hsl(var(--brand))` directly.
 * Returns null for malformed input.
 */
export function hexToHslParts(hex: string): string | null {
  const normalized = normalizeWidgetHex(hex);
  if (!normalized) return null;
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        break;
      case g:
        h = ((b - r) / d + 2) / 6;
        break;
      default:
        h = ((r - g) / d + 4) / 6;
        break;
    }
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

/**
 * Accent override tokens (`--brand`, `--brand-hover`, …) for a hex colour.
 * Applied inline on the widget root in the app and dashboard preview, and
 * translated to CSS for the embed's shadow root by `widgetAccentCss`. Returns
 * an empty object for null or malformed input.
 */
export function widgetAccentTokens(accentColor: string | null): Record<string, string> {
  if (!accentColor) return {};
  const parts = hexToHslParts(accentColor);
  if (!parts) return {};
  const lightness = Number(parts.split(" ")[2].replace("%", ""));
  const hover = `${parts.split(" ").slice(0, 2).join(" ")} ${Math.max(0, lightness - 8)}%`;
  return {
    "--brand": parts,
    "--brand-hover": hover,
    "--brand-muted": `${parts} / 0.1`,
    "--brand-border": `${parts} / 0.28`,
  };
}

/**
 * The `:host{}` rule form of `widgetAccentTokens`, for stylesheets that need
 * the override as CSS text rather than inline style properties.
 */
export function widgetAccentCss(accentColor: string | null): string {
  const tokens = widgetAccentTokens(accentColor);
  const body = Object.entries(tokens)
    .map(([key, value]) => `${key}:${value};`)
    .join("");
  return body ? `:host{${body}}` : "";
}
