/**
 * Community insights store, feedback, roadmap and changelog.
 *
 * Designed ahead of the API, like the community draft store: the app keeps
 * the workspace's insight data in localStorage and seeds it with the demo
 * content shown on the public pages. Swap the storage calls for API calls
 * when the backend lands, the shapes stay.
 */

const FEEDBACK_KEY = "waitimo:community-feedback";
const ROADMAP_KEY = "waitimo:community-roadmap";
const CHANGELOG_KEY = "waitimo:community-changelog";

export type FeedbackStatus = "pending" | "in_review" | "planned" | "in_progress" | "shipped";

export const FEEDBACK_STATUSES: FeedbackStatus[] = [
  "pending",
  "in_review",
  "planned",
  "in_progress",
  "shipped",
];

export const FEEDBACK_STATUS_META: Record<
  FeedbackStatus,
  { label: string; dot: string; description: string }
> = {
  pending: { label: "Pending", dot: "bg-fg-faint", description: "Just arrived from members." },
  in_review: { label: "In review", dot: "bg-warning", description: "Being looked at by the team." },
  planned: { label: "Planned", dot: "bg-info", description: "Agreed on, waiting for a slot." },
  in_progress: { label: "In Progress", dot: "bg-info", description: "Being built right now." },
  shipped: { label: "Shipped", dot: "bg-success", description: "Live for everyone." },
};

export type FeedbackItem = {
  id: string;
  title: string;
  body: string;
  author: string;
  source: string;
  votes: number;
  status: FeedbackStatus;
  createdAt: string;
};

export type RoadmapStage = "planned" | "in_progress" | "complete";

export const ROADMAP_STAGES: RoadmapStage[] = ["planned", "in_progress", "complete"];

export const ROADMAP_STAGE_META: Record<
  RoadmapStage,
  { label: string; dot: string; description: string }
> = {
  planned: { label: "Planned", dot: "bg-info", description: "Agreed on, not started yet." },
  in_progress: { label: "In Progress", dot: "bg-info", description: "Being built right now." },
  complete: { label: "Complete", dot: "bg-success", description: "Shipped and live for everyone." },
};

export type RoadmapItem = {
  id: string;
  title: string;
  body: string;
  tag: string;
  stage: RoadmapStage;
};

export type ChangelogTag = "New" | "Improved" | "Fixed";

export const CHANGELOG_TAGS: ChangelogTag[] = ["New", "Improved", "Fixed"];

/** Badge colours for the built-in tags; custom tags fall back to neutral grey. */
export const CHANGELOG_TAG_COLORS: Record<string, string> = {
  New: "#0ea472",
  Improved: "#3b6fd4",
  Fixed: "#c9871b",
};

export function changelogTagColor(tag: string, overrides?: Record<string, string> | null): string {
  return overrides?.[tag] ?? CHANGELOG_TAG_COLORS[tag] ?? "#71717a";
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const value = Number.parseInt(full.slice(0, 6) || "000000", 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** Community-style soft chip: a light tint of the colour with matching text. */
export function softChipStyle(color: string): { background: string; color: string } {
  const [r, g, b] = hexToRgb(color);
  return {
    background: `rgba(${r}, ${g}, ${b}, 0.13)`,
    color: `color-mix(in srgb, ${color} 76%, #18181b 24%)`,
  };
}

/** Soft chip for a changelog tag, resolved from its configured colour. */
export function changelogTagChipStyle(
  tag: string,
  overrides?: Record<string, string> | null,
): { background: string; color: string } {
  return softChipStyle(changelogTagColor(tag, overrides));
}

export type ChangelogEntry = {
  id: string;
  date: string;
  /** ISO timestamp; while in the future the entry stays hidden publicly. */
  scheduledAt?: string | null;
  /** Built-in tags (New / Improved / Fixed) plus any custom tag the owner adds. */
  tag: string;
  title: string;
  body: string;
  points: string[];
  published: boolean;
};

export type ChangelogStatus = "draft" | "scheduled" | "published";

/** Draft → Scheduled (future timestamp) → Published. */
export function changelogEntryStatus(entry: {
  published: boolean;
  scheduledAt?: string | null;
}): ChangelogStatus {
  if (!entry.published) return "draft";
  if (entry.scheduledAt && Date.parse(entry.scheduledAt) > Date.now()) return "scheduled";
  return "published";
}

export function formatScheduleLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function readJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private mode, quota); the session still works in memory.
  }
}

export function newInsightId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/* ── Feedback ─────────────────────────────────────────────────────────────── */


export function loadFeedbackItems(): FeedbackItem[] {
  const stored = readJson<FeedbackItem[]>(FEEDBACK_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter((item) => item && typeof item.id === "string");
}

export function saveFeedbackItems(items: FeedbackItem[]): void {
  writeJson(FEEDBACK_KEY, items);
}

/* ── Roadmap ──────────────────────────────────────────────────────────────── */


/** Stored boards from before the Planned / In Progress / Complete rename. */
const LEGACY_ROADMAP_STAGES: Record<string, RoadmapStage> = {
  now: "in_progress",
  next: "planned",
  later: "planned",
};

function normalizeRoadmapStage(value: unknown): RoadmapStage {
  if ((ROADMAP_STAGES as readonly string[]).includes(value as string)) {
    return value as RoadmapStage;
  }
  return LEGACY_ROADMAP_STAGES[String(value)] ?? "planned";
}

export function loadRoadmapItems(): RoadmapItem[] {
  const stored = readJson<RoadmapItem[]>(ROADMAP_KEY);
  if (!Array.isArray(stored)) return [];
  return stored
    .filter((item) => item && typeof item.id === "string")
    .map((item) => ({ ...item, stage: normalizeRoadmapStage(item.stage) }));
}

export function saveRoadmapItems(items: RoadmapItem[]): void {
  writeJson(ROADMAP_KEY, items);
}

/* ── Changelog ────────────────────────────────────────────────────────────── */


export function loadChangelogEntries(): ChangelogEntry[] {
  const stored = readJson<ChangelogEntry[]>(CHANGELOG_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter((entry) => entry && typeof entry.id === "string");
}

export function saveChangelogEntries(entries: ChangelogEntry[]): void {
  writeJson(CHANGELOG_KEY, entries);
}
