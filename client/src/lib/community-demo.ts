/**
 * Deterministic demo data for community surfaces.
 *
 * The community feature is designed against a local draft store (see
 * `community-store.ts`), so the analytics, activity, feed and member views
 * need believable data that stays stable for a given slug. Everything is
 * derived from a seeded PRNG, no randomness between renders, no API.
 */

import { DEFAULT_COMMUNITY_TAGS } from "@shared/community";
import type { ChangelogEntry, RoadmapItem } from "@/lib/community-insights-store";

export type DemoMember = {
  id: string;
  name: string;
  initials: string;
  hue: number;
  avatarUrl?: string | null;
  joinedAt: string;
  referrals: number;
  posts: number;
  badge: "Founding member" | "Top referrer" | "Rising star" | null;
};

/** Muted topic ramp, a tag keeps the same colour while it sits at the same index. */
export const TAG_PALETTE = [
  "#0ea472",
  "#3b6fd4",
  "#dc4c4c",
  "#c9871b",
  "#7c5cd6",
  "#5f9e8f",
  "#b06a8f",
  "#667085",
] as const;

export function buildTagColors(tags: string[]): Record<string, string> {
  const colors: Record<string, string> = {};
  tags.forEach((tag, index) => {
    colors[tag] = TAG_PALETTE[index % TAG_PALETTE.length];
  });
  return colors;
}

export type DemoAttachment = {
  id: string;
  name: string;
  url: string;
  kind: "image" | "file";
  size: number;
};

export type DemoPost = {
  id: string;
  author: DemoMember;
  title: string;
  body: string;
  tag: string;
  likes: number;
  comments: number;
  createdAt: string;
  pinned: boolean;
  attachments?: DemoAttachment[];
  scheduledAt?: string | null;
};

export type DemoComment = {
  id: string;
  author: DemoMember;
  body: string;
  createdAt: string;
  likes: number;
  replies: number;
  attachments?: DemoAttachment[];
  replyTo?: string;
  replyToId?: string;
};

export type DemoActivityKind = "join" | "post" | "referral" | "milestone" | "comment";

export type DemoActivity = {
  id: string;
  kind: DemoActivityKind;
  actor: DemoMember;
  detail: string;
  at: string;
};

export type AnalyticsPoint = {
  label: string;
  joins: number;
  referrals: number;
  posts: number;
};

/** Attachments are local-only for now, object URLs, no upload API yet. */
const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif|svg|bmp|heic|heif|tiff?)$/i;

export function buildAttachment(file: File): DemoAttachment {
  return {
    id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: file.name,
    url: URL.createObjectURL(file),
    kind:
      file.type.startsWith("image/") || IMAGE_EXTENSIONS.test(file.name) ? "image" : "file",
    size: file.size,
  };
}

export type CommunityStats = {
  members: number;
  posts: number;
  referrals: number;
  visits: number;
  engagement: number;
  newThisWeek: number;
  referralRate: number;
};

/* ── Seeded randomness ─────────────────────────────────────────────────── */

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST_NAMES = [
  "Maya", "Jonas", "Priya", "Theo", "Amara", "Luca", "Ines", "Noah",
  "Freya", "Ravi", "Sofia", "Emil", "Nadia", "Oscar", "Leila", "Milo",
  "Hana", "Jonah", "Zara", "Felix", "Ivy", "Arjun", "Elena", "Kofi",
];

const LAST_NAMES = [
  "Rahman", "Kowalski", "Sharma", "Bennett", "Okafor", "Moretti", "Silva",
  "Andersson", "Nakamura", "Petrov", "Haddad", "Lindqvist", "Osei", "Novak",
];

const POSTS: { title: string; body: string; tag: string }[] = [
  {
    title: "Referral links are working",
    body: "Two friends joined this morning. The founding member badge is a nice touch.",
    tag: "Feedback",
  },
  {
    title: "Invite link opens the homepage on iOS",
    body: "On mobile the invite lands on the homepage instead of the community page. Desktop works fine.",
    tag: "Bug",
  },
  {
    title: "Weekly digest of what shipped",
    body: "The feed is great but I keep missing the good bits. A Friday summary would be perfect.",
    tag: "Feature request",
  },
  {
    title: "Sharing with my founder group tonight",
    body: "Curious to see how the queue moves after a few dozen new signups.",
    tag: "Show and tell",
  },
  {
    title: "Pin a starter thread for new members",
    body: "New folks need somewhere obvious to say hello. A pinned intro thread would do it.",
    tag: "Feature request",
  },
  {
    title: "Any other design tools folks here?",
    body: "Would love to compare notes on onboarding patterns and empty states.",
    tag: "Question",
  },
  {
    title: "Onboarding is the smoothest I have seen",
    body: "Coming from a beta product, this was genuinely fast. Nice work team.",
    tag: "Feedback",
  },
  {
    title: "Invited three teammates already",
    body: "Got my invite yesterday and the workspace flow just works.",
    tag: "Show and tell",
  },
  {
    title: "The reward ladder is perfect",
    body: "Feels like a clear next step instead of an abstract points total.",
    tag: "Feedback",
  },
];

const ACTIVITY_DETAILS: Record<DemoActivityKind, string[]> = {
  join: [
    "joined the community",
    "joined through {referrer}'s referral link",
    "accepted the invite and joined",
  ],
  post: [
    "posted in the feed",
    "shared feedback in the feed",
    "started a discussion",
  ],
  referral: [
    "referred {count} new members",
    "moved up the queue with {count} referrals",
    "brought in {count} people this week",
  ],
  milestone: [
    "the community passed {count} members",
    "{count} referral signups were confirmed",
    "the feed reached {count} posts",
  ],
  comment: [
    "replied to a post",
    "commented on the pinned thread",
    "reacted to a member update",
  ],
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function pick<T>(rand: () => number, list: readonly T[]): T {
  return list[Math.floor(rand() * list.length)];
}

function daysAgo(days: number, rand: () => number): string {
  const jitter = Math.floor(rand() * 8 * HOUR);
  return new Date(Date.now() - days * DAY - jitter).toISOString();
}

/* ── Builders ──────────────────────────────────────────────────────────── */

export function buildDemoMembers(slug: string, count?: number): DemoMember[] {
  const seed = hashString(`members:${slug}`);
  const rand = mulberry32(seed);
  const total = count ?? 18 + Math.floor(rand() * 10);
  const members: DemoMember[] = [];

  for (let i = 0; i < total; i += 1) {
    const first = pick(rand, FIRST_NAMES);
    const last = pick(rand, LAST_NAMES);
    const name = `${first} ${last}`;
    const referrals = Math.max(0, Math.floor(rand() * rand() * 32));
    const posts = Math.max(0, Math.floor(rand() * rand() * 12));
    members.push({
      id: `m${i + 1}`,
      name,
      initials: `${first[0]}${last[0]}`.toUpperCase(),
      hue: Math.floor(rand() * 360),
      joinedAt: daysAgo(Math.floor(rand() * 45), rand),
      referrals,
      posts,
      badge:
        referrals >= 20 ? "Top referrer" : posts >= 6 ? "Rising star" : i < 6 ? "Founding member" : null,
    });
  }

  return members.sort((a, b) => Date.parse(b.joinedAt) - Date.parse(a.joinedAt));
}

export type DemoMemberProfile = {
  username: string;
  bio: string;
  location: string;
  website: string | null;
  followers: number;
  following: number;
};

const MEMBER_BIOS = [
  "Building in public and collecting feedback one launch at a time.",
  "Designer by day, community lurker by night. Always happy to swap notes.",
  "Shipping small, shipping often. Here for the early-access energy.",
  "Founder figuring it out in the open. Ask me about onboarding flows.",
  "Product person who reads every changelog. Big fan of fast iterations.",
  "Just here to learn, share what works and cheer everyone else on.",
  "Writer and builder. I turn user interviews into roadmap items.",
  "Growth experiments, referral loops and good coffee.",
];

const MEMBER_LOCATIONS = [
  "Berlin, Germany",
  "Lisbon, Portugal",
  "Austin, United States",
  "Toronto, Canada",
  "London, United Kingdom",
  "Lagos, Nigeria",
  "Bangalore, India",
  "Sydney, Australia",
  "Amsterdam, Netherlands",
  "São Paulo, Brazil",
];

export function buildDemoMemberProfile(slug: string, member: DemoMember): DemoMemberProfile {
  const rand = mulberry32(hashString(`profile:${slug}:${member.id}`));
  const username = member.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 20);
  return {
    username: username || member.id,
    bio: pick(rand, MEMBER_BIOS),
    location: pick(rand, MEMBER_LOCATIONS),
    website: rand() > 0.45 ? `${username}.com` : null,
    followers: 18 + Math.floor(rand() * 320),
    following: 6 + Math.floor(rand() * 120),
  };
}

/** Daily contribution counts for the last `weeks` weeks, oldest first. */
export function buildMemberContributions(
  slug: string,
  member: DemoMember,
  weeks = 20,
): number[] {
  const rand = mulberry32(hashString(`contributions:${slug}:${member.id}`));
  const bias = Math.min(0.35, member.posts * 0.02 + member.referrals * 0.01);
  return Array.from({ length: weeks * 7 }, () => {
    if (rand() < 0.52 - bias) return 0;
    return 1 + Math.floor(rand() * 4);
  });
}

export function buildDemoPosts(
  slug: string,
  members: DemoMember[],
  tags: string[] = DEFAULT_COMMUNITY_TAGS,
): DemoPost[] {
  if (members.length === 0) return [];
  const rand = mulberry32(hashString(`posts:${slug}`));
  const authors = members;
  const topicPool = tags.length > 0 ? tags : DEFAULT_COMMUNITY_TAGS;
  const count = 6 + Math.floor(rand() * 3);
  const posts: DemoPost[] = [];

  for (let i = 0; i < count; i += 1) {
    const author = authors[Math.floor(rand() * Math.min(authors.length, 10))];
    const source = POSTS[i % POSTS.length];
    // Keep the seeded tag when the owner still offers it, otherwise spread the
    // demo posts across their topics so every filter has something to show.
    const seeded = topicPool.find((tag) => tag.toLowerCase() === source.tag.toLowerCase());
    const tag = seeded ?? topicPool[i % topicPool.length];
    posts.push({
      id: `p${i + 1}`,
      author,
      title: source.title,
      body: source.body,
      tag,
      likes: 3 + Math.floor(rand() * 48),
      comments: Math.floor(rand() * 9),
      createdAt: daysAgo(i * 2 + Math.floor(rand() * 2), rand),
      pinned: i === 0,
    });
  }

  return posts.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

const COMMENT_BODIES = [
  "Same here, we hit this on our side too.",
  "Thanks for flagging this. Looking into it now.",
  "+1, this would help our team a lot.",
  "Great write-up. Sharing it with the rest of the team.",
  "Works on desktop for me, so it looks mobile-specific.",
  "Adding this to the board so it stays on the radar.",
  "Appreciate the detail. Makes this easy to reproduce.",
  "Just tried it again and the latest build works fine.",
  "Happy to help test a fix when there is one.",
  "This is exactly the flow we were hoping for.",
];

function buildComments(
  slug: string,
  key: string,
  createdAt: string,
  requested: number,
  members: DemoMember[],
): DemoComment[] {
  if (members.length === 0) return [];
  const rand = mulberry32(hashString(`comments:${slug}:${key}`));
  const authors = members;
  const count = Math.min(Math.max(requested, 0), 12);
  const latest = Date.now() - 5 * 60_000;
  let cursor = Date.parse(createdAt);
  const comments: DemoComment[] = [];

  for (let i = 0; i < count; i += 1) {
    cursor += (2 + Math.floor(rand() * 20)) * HOUR;
    comments.push({
      id: `${key}-c${i + 1}`,
      author: authors[Math.floor(rand() * authors.length)],
      body: pick(rand, COMMENT_BODIES),
      createdAt: new Date(Math.min(cursor, latest)).toISOString(),
      likes: Math.floor(rand() * rand() * 14),
      replies: Math.floor(rand() * rand() * 4),
    });
  }

  return comments.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function buildDemoComments(slug: string, post: DemoPost, members: DemoMember[]): DemoComment[] {
  return buildComments(slug, post.id, post.createdAt, post.comments, members);
}

export function buildDemoReplies(
  slug: string,
  post: DemoPost,
  comment: DemoComment,
  members: DemoMember[],
): DemoComment[] {
  if (members.length === 0) return [];
  const rand = mulberry32(hashString(`replies:${slug}:${post.id}:${comment.id}`));
  const authors = members;
  const base = Date.parse(comment.createdAt);
  return Array.from({ length: comment.replies }, (_, index) => {
    const author = authors[Math.floor(rand() * authors.length)];
    const at = base + (1 + Math.floor(rand() * 10)) * HOUR;
    return {
      id: `${comment.id}-r${index + 1}`,
      author,
      body: pick(rand, COMMENT_BODIES),
      createdAt: new Date(Math.min(at, Date.now() - 60_000)).toISOString(),
      likes: Math.floor(rand() * rand() * 8),
      replies: 0,
    };
  });
}

/** Stable 0–3 comment count so changelog list items can show the tally. */
export function changelogCommentCount(entryId: string): number {
  return hashString(`changelog-comments:${entryId}`) % 4;
}

export function buildDemoChangelogComments(
  slug: string,
  entry: { id: string; date: string },
  members: DemoMember[],
): DemoComment[] {
  return buildComments(
    slug,
    `changelog:${entry.id}`,
    `${entry.date}T12:00:00.000Z`,
    changelogCommentCount(entry.id),
    members,
  );
}

/** Stable 0–3 comment count so roadmap cards can show the tally. */
export function roadmapCommentCount(itemId: string): number {
  return hashString(`roadmap-comments:${itemId}`) % 4;
}

export function buildDemoRoadmapComments(
  slug: string,
  item: { id: string },
  members: DemoMember[],
): DemoComment[] {
  // Roadmap items carry no date of their own, so comments sit a stable few
  // weeks back from today, deterministic per item.
  const age = 3 + (hashString(`roadmap-age:${item.id}`) % 45);
  const createdAt = new Date(Date.now() - age * DAY).toISOString();
  return buildComments(slug, `roadmap:${item.id}`, createdAt, roadmapCommentCount(item.id), members);
}

export function buildDemoActivity(slug: string, members: DemoMember[]): DemoActivity[] {
  if (members.length === 0) return [];
  const rand = mulberry32(hashString(`activity:${slug}`));
  const actors = members;
  const kinds: DemoActivityKind[] = ["join", "referral", "post", "join", "comment", "referral", "join", "post", "milestone"];
  const activity: DemoActivity[] = [];

  for (let i = 0; i < 18; i += 1) {
    const kind = kinds[i % kinds.length];
    const actor = actors[Math.floor(rand() * actors.length)];
    const template = pick(rand, ACTIVITY_DETAILS[kind]);
    const count = kind === "milestone" ? 25 + Math.floor(rand() * 175) : 1 + Math.floor(rand() * 12);
    const detail = template
      .replace("{referrer}", actors[Math.floor(rand() * 6)]?.name ?? "a member")
      .replace("{count}", String(count));
    activity.push({
      id: `a${i + 1}`,
      kind,
      actor,
      detail,
      at: daysAgo(i * 0.6 + Math.floor(rand() * 2), rand),
    });
  }

  return activity.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function buildAnalyticsSeries(slug: string, days = 30): AnalyticsPoint[] {
  const rand = mulberry32(hashString(`analytics:${slug}`));
  const points: AnalyticsPoint[] = [];
  const baseJoins = 2 + rand() * 3;

  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(Date.now() - i * DAY);
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const wave = 1 + Math.sin((days - i) / 4) * 0.35;
    const joins = Math.max(0, Math.round((baseJoins + rand() * 4) * wave * (weekend ? 0.6 : 1)));
    points.push({
      label: date.toLocaleDateString(undefined, days > 14 ? { month: "short", day: "numeric" } : { weekday: "short" }),
      joins,
      referrals: Math.max(0, Math.round(joins * (0.4 + rand() * 0.5))),
      posts: Math.max(0, Math.round(joins * (0.15 + rand() * 0.3))),
    });
  }

  return points;
}

export function buildCommunityStats(slug: string, members: DemoMember[]): CommunityStats {
  const rand = mulberry32(hashString(`stats:${slug}`));
  const referralTotal = members.reduce((sum, member) => sum + member.referrals, 0);
  return {
    members: members.length,
    posts: 24 + Math.floor(rand() * 40),
    referrals: referralTotal,
    visits: 1200 + Math.floor(rand() * 2600),
    engagement: Math.round(58 + rand() * 26),
    newThisWeek: 6 + Math.floor(rand() * 14),
    referralRate: Math.round(38 + rand() * 22),
  };
}

/** "3h ago" style relative time for feeds. */
export function timeAgo(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  const minutes = Math.max(1, Math.round(diff / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * `timeAgo` prefixed with "on" only when it reads as a date ("on Oct 3").
 * Relative labels are already phrases, "on 25m ago" is wrong.
 */
export function timeAgoLabel(iso: string): string {
  const label = timeAgo(iso);
  return /^\d+[mhd] ago$/.test(label) ? label : `on ${label}`;
}

export function formatDayHeading(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - DAY);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

/* ── Demo roadmap & changelog (landing template preview only) ───────────── */

const DEMO_ROADMAP: RoadmapItem[] = [
  {
    id: "rm-rewards",
    title: "Referral rewards",
    body: "Set a rule per reward: bring X confirmed referrals, unlock a queue boost or a coupon code.",
    tag: "Referrals",
    stage: "in_progress",
  },
  {
    id: "rm-csv-import",
    title: "Import members from CSV",
    body: "Bring an existing list across in one go, with dedupe against people already on the page.",
    tag: "Members",
    stage: "in_progress",
  },
  {
    id: "rm-domains",
    title: "Custom domains",
    body: "Serve your waitlist at join.yourdomain.com instead of the shared /w/ link.",
    tag: "Publishing",
    stage: "in_progress",
  },
  {
    id: "rm-sequences",
    title: "Email sequences",
    body: "Welcome and reminder emails you can write once and let run for every new signup.",
    tag: "Email",
    stage: "planned",
  },
  {
    id: "rm-integrations",
    title: "Integrations",
    body: "Push new members straight into Zapier, Slack and your CRM as they confirm.",
    tag: "Integrations",
    stage: "planned",
  },
  {
    id: "rm-roles",
    title: "Team roles and permissions",
    body: "Editors for copy, viewers for numbers and owners for billing, per workspace.",
    tag: "Teams",
    stage: "planned",
  },
  {
    id: "rm-ab-testing",
    title: "A/B test signup pages",
    body: "Run two headlines or templates against each other and keep the winner.",
    tag: "Analytics",
    stage: "planned",
  },
  {
    id: "rm-api",
    title: "Public API",
    body: "Read members and write signups from your own product with a scoped key.",
    tag: "Developers",
    stage: "planned",
  },
  {
    id: "rm-languages",
    title: "Multi-language pages",
    body: "Publish the same waitlist in several languages with automatic detection.",
    tag: "Publishing",
    stage: "planned",
  },
];

const DEMO_CHANGELOG: ChangelogEntry[] = [
  {
    id: "cl-choice-fields",
    date: "2026-09-18",
    tag: "New",
    title: "Choice fields on signup forms",
    body: "Ask people a question on the way in (role, company size, use case) and let them pick from a list.",
    points: ["One row per option, no comma wrangling", "Matches your template's corners and colours"],
    published: true,
  },
  {
    id: "cl-colours",
    date: "2026-09-04",
    tag: "Improved",
    title: "Full control over template colours",
    body: "The Colours tab now covers the hero band, the accent and the signup button separately, and the logo is uploaded instead of linked.",
    points: ["Separate background, accent and button colours", "Upload a logo (PNG or SVG)"],
    published: true,
  },
  {
    id: "cl-typefaces",
    date: "2026-08-21",
    tag: "New",
    title: "Ten typefaces for your pages",
    body: "Header and subtext typography are now set independently, with a curated stack of Google fonts that load with the page.",
    points: ["Header and subtext typography split", "Inter, DM Sans, Playfair, Fraunces and more"],
    published: true,
  },
  {
    id: "cl-spacing",
    date: "2026-08-07",
    tag: "Fixed",
    title: "Section blocks respect your spacing",
    body: "Adding a section no longer shifts the rest of the page. Headings, lists and footer links all use the same rhythm.",
    points: [],
    published: true,
  },
  {
    id: "cl-rewards",
    date: "2026-07-24",
    tag: "New",
    title: "Referral rewards",
    body: "Set one rule per reward: bring X confirmed referrals, unlock a queue boost or a coupon code.",
    points: ["Position boosts move members up the queue", "Coupon codes unlock automatically at the target"],
    published: true,
  },
  {
    id: "cl-preview",
    date: "2026-07-10",
    tag: "Improved",
    title: "A faster editor preview",
    body: "The live preview now keeps your scroll position while you edit, and publishing is one toggle with an instant status check.",
    points: [],
    published: true,
  },
];

/** Demo roadmap/changelog for the landing template preview only. */
export function buildDemoRoadmap(): RoadmapItem[] {
  return DEMO_ROADMAP.map((item) => ({ ...item }));
}

export function buildDemoChangelog(): ChangelogEntry[] {
  return DEMO_CHANGELOG.map((entry) => ({ ...entry, points: [...entry.points] }));
}
