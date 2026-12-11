import { ACCENT_SWATCHES, DEFAULT_WAITLIST_ACCENT } from "./waitlist";
import { normalizeCustomHostname } from "./host";

/**
 * Community configuration shared by the community editor, the analytics and
 * activity surfaces, and the public community page renderer. Everything here
 * maps to a control in the editor, and the renderer knows how to draw all of
 * it, the same contract the waitlist config uses.
 */

export const COMMUNITY_SECTION_IDS = ["feed", "changelog", "roadmap", "about"] as const;
export type CommunitySectionId = (typeof COMMUNITY_SECTION_IDS)[number];

export const COMMUNITY_SECTION_META: Record<
  CommunitySectionId,
  { label: string; blurb: string }
> = {
  feed: {
    label: "Stream",
    blurb: "Updates and discussion posts from you and your members.",
  },
  changelog: {
    label: "Changelog",
    blurb: "Everything that has shipped, newest first.",
  },
  roadmap: {
    label: "Roadmap",
    blurb: "What is planned, in progress and complete.",
  },
  about: {
    label: "About",
    blurb: "An introduction to the community, plus the house rules.",
  },
};

export const COMMUNITY_VISIBILITIES = ["public", "private"] as const;
export type CommunityVisibility = (typeof COMMUNITY_VISIBILITIES)[number];

/**
 * How a confirmed waitlist member gets into the community:
 * - `manual`: the owner reviews every request.
 * - `on_join`: approved as soon as they confirm their email.
 * - `on_launch`: approved when the owner launches the community.
 *
 * `auto` is the legacy value for `on_join`; normalization keeps old rows working.
 */
export const COMMUNITY_APPROVALS = ["manual", "on_join", "on_launch"] as const;
export type CommunityApproval = (typeof COMMUNITY_APPROVALS)[number];

/** True when a confirmed waitlist member should be approved right away. */
export function communityApprovesOnJoin(
  approval: CommunityApproval,
  launchedAt: Date | string | null | undefined,
): boolean {
  return approval === "on_join" || (approval === "on_launch" && Boolean(launchedAt));
}

/**
 * Whether confirmed waitlist members may enter this community. Owners can turn
 * this off to keep everyone new out, even while the board is public.
 */
export function communityAllowsWaitlistJoin(
  config: Pick<CommunityConfig, "allowWaitlistJoin">,
): boolean {
  return config.allowWaitlistJoin;
}

/**
 * Who can read a launched board right now.
 *
 * - `closed`: not launched yet. Approved members and the workspace team only.
 * - `private`: launched private. Approved members and the workspace team only.
 * - `waitlist`: launched public while the workspace is in Collect. Only that
 *   workspace's waitlist subscribers (and the team) may read it.
 * - `public`: launched public while the workspace is Live. Anyone may read it.
 */
export const COMMUNITY_BOARD_AUDIENCES = ["closed", "private", "waitlist", "public"] as const;
export type CommunityBoardAudience = (typeof COMMUNITY_BOARD_AUDIENCES)[number];

export function communityBoardAudience(
  config: Pick<CommunityConfig, "visibility">,
  launchedAt: Date | string | null | undefined,
  stage: string | null | undefined,
): CommunityBoardAudience {
  if (!launchedAt) return "closed";
  if (config.visibility === "private") return "private";
  return stage === "live" ? "public" : "waitlist";
}

/**
 * Direct signups come from the member auth page, not a waitlist. They are only
 * open while the board is public to everyone (Live). A Collect-stage public
 * board is still limited to waitlist subscribers, so it must not create new
 * accounts. Passing no context keeps the legacy config-only check.
 */
export function communityAllowsDirectSignup(
  config: Pick<CommunityConfig, "visibility">,
  context?: {
    launchedAt?: Date | string | null;
    stage?: string | null;
  },
): boolean {
  if (!context) return config.visibility === "public";
  return communityBoardAudience(config, context.launchedAt ?? null, context.stage) === "public";
}

/**
 * Workspace roles that can write to the board even when member posting is off.
 * Before launch their feed entries are updates; after launch they are posts.
 */
export const COMMUNITY_WRITE_ROLES = ["owner", "admin", "editor"] as const;

/** True when a workspace role may publish to a community's stream. */
export function communityRoleCanWrite(role: string | null | undefined): boolean {
  return Boolean(role) && (COMMUNITY_WRITE_ROLES as readonly string[]).includes(role as string);
}

/**
 * What the public board may actually do right now.
 *
 * A community is a private, read-only board until the owner launches it.
 * Launch flips the stored config to public and turns member posting on;
 * enforcing it here means an old row or a pre-launch settings tweak can never
 * leak a public, writable board early.
 */
export function effectiveCommunityConfig(
  config: CommunityConfig,
  launchedAt: Date | string | null | undefined,
): CommunityConfig {
  if (launchedAt) return config;
  return { ...config, visibility: "private", membersCanPost: false };
}

/** Optional "you're in" email sent when a waitlist subscriber gains access. */
export type CommunityWelcomeEmail = {
  enabled: boolean;
  subject: string;
  body: string;
};

export type CommunityConfig = {
  name: string;
  tagline: string;
  about: string;
  logoUrl: string | null;
  ctaLabel: string;
  welcome: string;
  tags: string[];
  /** Optional per-stack colour overrides; missing stacks use the default ramp. */
  tagColors: Record<string, string>;
  /** Changelog tag colours, keyed by tag name (built-in and custom tags). */
  changelogTagColors: Record<string, string>;
  /** Stacks that stay visible but no longer accept new posts. */
  disabledTags: string[];
  visibility: CommunityVisibility;
  approval: CommunityApproval;
  /** Let confirmed waitlist members join. Off closes the waitlist door. */
  allowWaitlistJoin: boolean;
  membersCanPost: boolean;
  /** Let members post without showing their name. */
  anonymousPosting: boolean;
  /** Let signed-out visitors post without an account. */
  guestPosting: boolean;
  accent: string;
  /** Primary button colour. Null follows the accent. */
  button: string | null;
  theme: "light" | "dark";
  customDomain: string;
  sections: Record<CommunitySectionId, boolean>;
  emails: {
    welcome: CommunityWelcomeEmail;
  };
};

export const COMMUNITY_ACCENTS = ACCENT_SWATCHES;

export const COMMUNITY_MAX_NAME = 60;
export const COMMUNITY_MAX_TAGLINE = 160;
export const COMMUNITY_MAX_ABOUT = 1200;
export const COMMUNITY_MAX_WELCOME = 240;
export const COMMUNITY_MAX_DOMAIN = 120;
export const COMMUNITY_MAX_WELCOME_SUBJECT = 120;
export const COMMUNITY_MAX_WELCOME_BODY = 2000;

/** Stream topics members can filter by. Kept small so the feed stays readable. */
export const COMMUNITY_MAX_TAGS = 8;
export const COMMUNITY_MAX_TAG_LENGTH = 24;

/** Topics a community starts with, the post types the demo feed already uses. */
export const DEFAULT_COMMUNITY_TAGS = [
  "Feedback",
  "Feature request",
  "Bug",
  "Question",
];

/** Trims, de-dupes and clamps a tag list. Never returns an empty list. */
export function normalizeCommunityTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_COMMUNITY_TAGS];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const tag = value.replace(/\s+/g, " ").trim().slice(0, COMMUNITY_MAX_TAG_LENGTH);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= COMMUNITY_MAX_TAGS) break;
  }
  return tags.length > 0 ? tags : [...DEFAULT_COMMUNITY_TAGS];
}

/**
 * Normalises a user-entered hex colour to a lowercase six-digit value.
 * Three-digit shorthand is expanded so every stored colour round-trips.
 */
export function normalizeCommunityHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split("")
      .map((char) => char + char)
      .join("")}`.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean}`.toLowerCase();
  return null;
}

/** Keeps only valid hex overrides that still belong to a current stack. */
export function normalizeCommunityTagColors(
  raw: unknown,
  tags: string[],
): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const colors: Record<string, string> = {};
  for (const tag of tags) {
    const value = normalizeCommunityHex(source[tag]);
    if (value) colors[tag] = value;
  }
  return colors;
}

/** Keeps only disabled entries that still match a current stack, in tag order. */
export function normalizeCommunityDisabledTags(raw: unknown, tags: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const byLower = new Map(tags.map((tag) => [tag.toLowerCase(), tag]));
  const disabled: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const tag = byLower.get(value.trim().toLowerCase());
    if (!tag || disabled.includes(tag)) continue;
    disabled.push(tag);
  }
  return disabled;
}

/** Keeps well-formed hex overrides for changelog tags (custom tags included). */
export function normalizeChangelogTagColors(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const colors: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(source)) {
    if (count >= 40) break;
    const tag = key.replace(/\s+/g, " ").trim().slice(0, COMMUNITY_MAX_TAG_LENGTH);
    const hex = normalizeCommunityHex(value);
    if (!tag || !hex) continue;
    colors[tag] = hex;
    count += 1;
  }
  return colors;
}

/** Placeholder copy pre-filled in the editor; `{{name}}` / `{{community_name}}` / `{{community_url}}` are replaced on send. */
export const DEFAULT_COMMUNITY_WELCOME_SUBJECT = "You're in, welcome to {{community_name}}";
export const DEFAULT_COMMUNITY_WELCOME_BODY =
  "Hi {{name}},\n\nYour spot in {{community_name}} is ready. Head over, say hello and introduce yourself.\n\n{{community_url}}";

export function slugifyCommunityName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return base || "community";
}

export function defaultCommunityConfig(name = "Your community"): CommunityConfig {
  return {
    name,
    tagline:
      "Join the people building with us, early access, behind-the-scenes updates, and a direct line to the team.",
    about:
      "This is where our early community gathers. Members get first look at what we ship, a place to swap notes with other builders, and a say in what comes next.",
    logoUrl: null,
    ctaLabel: "Join community",
    welcome:
      "You're in. Introduce yourself in the stream and share your referral link to unlock the founding member badge.",
    tags: [...DEFAULT_COMMUNITY_TAGS],
    tagColors: {},
    changelogTagColors: {},
    disabledTags: [],
    visibility: "private",
    approval: "on_join",
    allowWaitlistJoin: true,
    membersCanPost: false,
    anonymousPosting: false,
    guestPosting: false,
    accent: DEFAULT_WAITLIST_ACCENT,
    button: null,
    theme: "light",
    customDomain: "",
    sections: {
      feed: true,
      changelog: true,
      roadmap: true,
      about: true,
    },
    emails: {
      welcome: {
        enabled: false,
        subject: DEFAULT_COMMUNITY_WELCOME_SUBJECT,
        body: DEFAULT_COMMUNITY_WELCOME_BODY,
      },
    },
  };
}

function clampText(value: unknown, max: number, fallback = ""): string {
  return String(value ?? fallback).slice(0, max);
}

/**
 * Merges a stored (possibly partial or legacy) community config onto the
 * defaults. Safe to call with an empty object.
 */
export function normalizeCommunityConfig(
  raw: unknown,
  fallbackName = "Your community",
): CommunityConfig {
  const base = defaultCommunityConfig(fallbackName);
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<CommunityConfig>;
  const sections = { ...base.sections, ...(source.sections ?? {}) };
  const welcomeSource = (source.emails?.welcome ?? {}) as Partial<CommunityWelcomeEmail>;
  const rawApproval = (source as { approval?: string }).approval;
  const tags = normalizeCommunityTags(source.tags);

  return {
    name: clampText(source.name, COMMUNITY_MAX_NAME) || fallbackName,
    tagline: clampText(source.tagline, COMMUNITY_MAX_TAGLINE, base.tagline),
    about: clampText(source.about, COMMUNITY_MAX_ABOUT, base.about),
    logoUrl: source.logoUrl ? clampText(source.logoUrl, 400) : null,
    ctaLabel: clampText(source.ctaLabel, 40) || base.ctaLabel,
    welcome: clampText(source.welcome, COMMUNITY_MAX_WELCOME, base.welcome),
    tags,
    tagColors: normalizeCommunityTagColors(source.tagColors, tags),
    changelogTagColors: normalizeChangelogTagColors(source.changelogTagColors),
    disabledTags: normalizeCommunityDisabledTags(source.disabledTags, tags),
    visibility: (COMMUNITY_VISIBILITIES as readonly string[]).includes(source.visibility ?? "")
      ? (source.visibility as CommunityVisibility)
      : base.visibility,
    approval:
      rawApproval === "auto"
        ? "on_join"
        : (COMMUNITY_APPROVALS as readonly string[]).includes(rawApproval ?? "")
          ? (rawApproval as CommunityApproval)
          : base.approval,
    allowWaitlistJoin: source.allowWaitlistJoin === true,
    membersCanPost: source.membersCanPost ?? base.membersCanPost,
    anonymousPosting: source.anonymousPosting === true,
    guestPosting: source.guestPosting === true,
    accent: normalizeCommunityHex(source.accent) ?? base.accent,
    button: normalizeCommunityHex(source.button),
    theme: source.theme === "dark" ? "dark" : "light",
    customDomain: normalizeCustomHostname(source.customDomain),
    sections,
    emails: {
      welcome: {
        enabled: welcomeSource.enabled === true,
        subject:
          clampText(welcomeSource.subject, COMMUNITY_MAX_WELCOME_SUBJECT) ||
          base.emails.welcome.subject,
        body: clampText(welcomeSource.body, COMMUNITY_MAX_WELCOME_BODY) || base.emails.welcome.body,
      },
    },
  };
}
