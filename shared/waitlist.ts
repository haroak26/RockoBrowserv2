import { z } from "zod";
import type { CommunityApproval } from "./community";
import type { Reward } from "./rewards";
import { normalizeCustomHostname } from "./host";

/**
 * Waitlist configuration shared by the API, the configurator and the public
 * page renderer. Kept deliberately small: everything here maps to a control
 * in the configurator, and every template knows how to render all of it.
 */

export const WAITLIST_TEMPLATES = ["round", "launch", "studio", "custom"] as const;
export type WaitlistTemplate = (typeof WAITLIST_TEMPLATES)[number];

/**
 * Templates offered in the configurator. `custom` still renders for pages that
 * already use it, but it is not a pickable option.
 */
export const WAITLIST_PICKABLE_TEMPLATES = ["round", "launch", "studio"] as const;

export const WAITLIST_TEMPLATE_META: Record<
  WaitlistTemplate,
  { label: string; blurb: string }
> = {
  round: {
    label: "Rocko Classic",
    blurb: "The classic Rocko card with soft, rounded corners.",
  },
  launch: {
    label: "Rocko Split",
    blurb: "Split layout. Copy on the left, signup on the right.",
  },
  studio: {
    label: "Rocko Studio",
    blurb: "A calm, full-brand page with line inputs and one clear next step.",
  },
  custom: {
    label: "Custom",
    blurb: "Your own markup. Variables drop live data straight into the page.",
  },
};

/**
 * Templates renamed or retired after launch. Old values may still arrive from
 * cached clients or environments where migrations have not run yet, so resolve
 * them to a current template instead of failing.
 */
export const LEGACY_WAITLIST_TEMPLATES: Record<string, WaitlistTemplate> = {
  classic: "round",
  ledger: "round",
  atelier: "launch",
  signal: "launch",
  enterprise: "launch",
  showcase: "launch",
  waitimo: "round",
  focus: "studio",
};

export function normalizeWaitlistTemplate(value: unknown): WaitlistTemplate {
  if (typeof value === "string") {
    if ((WAITLIST_TEMPLATES as readonly string[]).includes(value)) {
      return value as WaitlistTemplate;
    }
    const legacy = LEGACY_WAITLIST_TEMPLATES[value];
    if (legacy) return legacy;
  }
  return "round";
}

export const WAITLIST_FIELD_TYPES = ["text", "email", "url", "select", "longtext"] as const;
export type WaitlistFieldType = (typeof WAITLIST_FIELD_TYPES)[number];

export type WaitlistField = {
  key: string;
  label: string;
  type: WaitlistFieldType;
  required: boolean;
  placeholder?: string;
  options?: string[];
};

/** Flow page kinds are editor labels; the last page is always the submit step. */
export const WAITLIST_FLOW_PAGE_KINDS = ["welcome", "question", "final"] as const;
export type WaitlistFlowPageKind = (typeof WAITLIST_FLOW_PAGE_KINDS)[number];

export const WAITLIST_FLOW_PAGE_META: Record<
  WaitlistFlowPageKind,
  { label: string; blurb: string }
> = {
  welcome: {
    label: "Welcome",
    blurb: "A slide with copy and no questions. Visitors click Next to begin.",
  },
  question: {
    label: "Question",
    blurb: "One or more signup questions, with room for copy above them.",
  },
  final: {
    label: "Finish",
    blurb: "The last page submits the signup. It can hold the email question.",
  },
};

/**
 * One page in a multi-page waitlist flow. Pages own their copy and reference
 * signup fields by key; `form.fields` stays the single source of truth so
 * validation, export and connectors keep working unchanged.
 */
export type WaitlistFlowPage = {
  id: string;
  kind: WaitlistFlowPageKind;
  eyebrow: string;
  title: string;
  body: string;
  imageUrl?: string;
  /** Keys from `form.fields` rendered on this page. */
  fieldKeys: string[];
  /** Primary button label; empty falls back to Next or the waitlist CTA. */
  ctaLabel?: string;
  /** Small print shown under the buttons. */
  note?: string;
  /** Non-final pages may be skipped. */
  optional?: boolean;
};

export const WAITLIST_FLOW_PROGRESS = ["bar", "count", "none"] as const;
export type WaitlistFlowProgress = (typeof WAITLIST_FLOW_PROGRESS)[number];

export type WaitlistFlow = {
  enabled: boolean;
  pages: WaitlistFlowPage[];
  progress: WaitlistFlowProgress;
  backButton: boolean;
};

/** Optional content blocks the built-in templates can render below the hero. */
export const WAITLIST_SECTION_TYPES = [
  "text",
  "features",
  "faq",
  "quote",
  "steps",
  "stats",
  "testimonials",
  "image",
  "cta",
  "footer",
] as const;
export type WaitlistSectionType = (typeof WAITLIST_SECTION_TYPES)[number];

/**
 * Section types renamed after launch. Logos rows are now testimonials walls;
 * stored configs are resolved to the current type when normalised.
 */
export const LEGACY_WAITLIST_SECTION_TYPES: Record<string, WaitlistSectionType> = {
  logos: "testimonials",
};

export const WAITLIST_SECTION_META: Record<
  WaitlistSectionType,
  { label: string; blurb: string }
> = {
  text: {
    label: "Text block",
    blurb: "A heading and a paragraph of copy.",
  },
  features: {
    label: "Features",
    blurb: "A list of things people get, each with a short description.",
  },
  steps: {
    label: "Steps",
    blurb: "A numbered how-it-works list, three or four steps.",
  },
  faq: {
    label: "FAQ",
    blurb: "Questions people ask before they join, with answers.",
  },
  quote: {
    label: "Quote",
    blurb: "A single pull quote with an attribution.",
  },
  stats: {
    label: "Stats",
    blurb: "A row of numbers that build confidence, value and label.",
  },
  testimonials: {
    label: "Testimonials",
    blurb: "Quotes from early users, each with a name and role.",
  },
  image: {
    label: "Image",
    blurb: "A heading and copy on the left, an image on the right.",
  },
  cta: {
    label: "Call to action",
    blurb: "A mid-page prompt that links back to the signup form.",
  },
  footer: {
    label: "Footer",
    blurb: "A copyright line and a row of text links.",
  },
};

/**
 * Items are shared across section types:
 * - features: title + body
 * - steps: title + body (numbered)
 * - faq: title (question) + body (answer)
 * - stats: title (the value) + body (the label)
 * - testimonials: title (name) + role + body (quote)
 * - footer: title (link label) + body (link URL)
 */
export type WaitlistSectionItem = {
  title: string;
  body: string;
  /** Role or company line, used by testimonials. */
  role?: string;
};

export type WaitlistSection = {
  /** Stable id used for React keys and reordering. */
  id: string;
  type: WaitlistSectionType;
  heading: string;
  /** Paragraph copy for `text`, the quote itself for `quote`. */
  body: string;
  /** Quote attribution. */
  attribution: string;
  role: string;
  /** Image URL for `image` sections. */
  imageUrl?: string;
  /** Entries for `features` and `faq`. */
  items: WaitlistSectionItem[];
};

export const WAITLIST_FONTS = [
  "inter",
  "dm-sans",
  "jakarta",
  "manrope",
  "sora",
  "instrument-serif",
  "playfair",
  "fraunces",
  "space-grotesk",
  "jetbrains-mono",
] as const;
export type WaitlistFont = (typeof WAITLIST_FONTS)[number];

/** Display name and CSS stack for each typeface offered in the configurator. */
export const WAITLIST_FONT_META: Record<WaitlistFont, { label: string; stack: string }> = {
  inter: { label: "Inter", stack: '"Inter", ui-sans-serif, system-ui, sans-serif' },
  "dm-sans": { label: "DM Sans", stack: '"DM Sans", "Inter", ui-sans-serif, system-ui, sans-serif' },
  jakarta: { label: "Plus Jakarta Sans", stack: '"Plus Jakarta Sans", "Inter", ui-sans-serif, system-ui, sans-serif' },
  manrope: { label: "Manrope", stack: '"Manrope", "Inter", ui-sans-serif, system-ui, sans-serif' },
  sora: { label: "Sora", stack: '"Sora", "Inter", ui-sans-serif, system-ui, sans-serif' },
  "instrument-serif": {
    label: "Instrument Serif",
    stack: '"Instrument Serif", Georgia, "Times New Roman", serif',
  },
  playfair: {
    label: "Playfair Display",
    stack: '"Playfair Display", Georgia, "Times New Roman", serif',
  },
  fraunces: { label: "Fraunces", stack: '"Fraunces", Georgia, "Times New Roman", serif' },
  "space-grotesk": {
    label: "Space Grotesk",
    stack: '"Space Grotesk", "Inter", ui-sans-serif, system-ui, sans-serif',
  },
  "jetbrains-mono": {
    label: "JetBrains Mono",
    stack: '"JetBrains Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace',
  },
};

/** Typefaces renamed after launch, old ids resolve to a current font. */
const LEGACY_WAITLIST_FONTS: Record<string, WaitlistFont> = {
  sans: "inter",
  serif: "instrument-serif",
  grotesk: "space-grotesk",
  mono: "jetbrains-mono",
};

export function normalizeWaitlistFont(value: unknown): WaitlistFont {
  if (typeof value === "string") {
    if ((WAITLIST_FONTS as readonly string[]).includes(value)) return value as WaitlistFont;
    const legacy = LEGACY_WAITLIST_FONTS[value];
    if (legacy) return legacy;
  }
  return "inter";
}

export const WAITLIST_HEADING_WEIGHTS = ["medium", "semibold"] as const;
export type WaitlistHeadingWeight = (typeof WAITLIST_HEADING_WEIGHTS)[number];
/** Why a public waitlist is or isn't accepting new signups. */
export type WaitlistSignupState = "open" | "paused" | "full" | "draft" | "closed";

/**
 * Resolves whether a public waitlist accepts signups. `total` counts every
 * subscriber (confirmed or pending) against the plan cap, matching the public
 * page's `full` flag.
 */
export function waitlistSignupState(
  status: string,
  total: number,
  cap: number | null,
): WaitlistSignupState {
  if (status === "draft") return "draft";
  if (status === "closed") return "closed";
  if (status === "paused") return "paused";
  if (cap !== null && total >= cap) return "full";
  return "open";
}

export const WAITLIST_RADII = ["sharp", "soft", "round"] as const;
export type WaitlistRadius = (typeof WAITLIST_RADII)[number];
export const WAITLIST_ALIGNMENTS = ["left", "center"] as const;
export type WaitlistAlignment = (typeof WAITLIST_ALIGNMENTS)[number];

export const WAITLIST_CUSTOM_COLOR_TARGETS = [
  "headline",
  "subheadline",
  "note",
  "count",
  "button",
] as const;
export type WaitlistCustomColorTarget = (typeof WAITLIST_CUSTOM_COLOR_TARGETS)[number];
export const WAITLIST_CUSTOM_COLOR_LABELS: Record<WaitlistCustomColorTarget, string> = {
  headline: "Headline",
  subheadline: "Subheadline",
  note: "Small print",
  count: "Member count",
  button: "Button",
};

export type WaitlistConfig = {
  template: WaitlistTemplate;
  brand: {
    name: string;
    logoUrl: string | null;
    /** Page canvas colour. Null keeps the theme default (white / near-black). */
    background: string | null;
    /** Accent used for links, marks and highlights. */
    accent: string;
    /** Primary button colour. Null follows the accent. */
    button: string | null;
    /** Per-element and per-section colour overrides picked from the preview. */
    colors?: Record<string, string>;
    theme: "light" | "dark";
    /** Typeface for headlines and section headings. */
    font: WaitlistFont;
    /** Typeface for subtext and body copy. */
    bodyFont: WaitlistFont;
    headingWeight: WaitlistHeadingWeight;
    radius: WaitlistRadius;
    align: WaitlistAlignment;
  };
  content: {
    eyebrow: string;
    headline: string;
    subheadline: string;
    ctaLabel: string;
    note: string;
    /** Optional product shot or illustration shown in the hero. */
    heroImageUrl: string | null;
  };
  sections: WaitlistSection[];
  /** Multi-page signup flow. Disabled renders the form on one page. */
  flow: WaitlistFlow;
  form: {
    fields: WaitlistField[];
    showCount: boolean;
  };
  success: {
    headline: string;
    body: string;
    showReferral: boolean;
  };
  custom: {
    html: string;
    css: string;
    successHtml: string;
  };
  /** Custom domain the waitlist is served from. Empty until one is connected. */
  customDomain: string;
};

/** The keys that can never be renamed or removed from the form. */
export const WAITLIST_CORE_FIELDS = ["email"] as const;

/** Spots a subscriber moves up the list per confirmed referral. */
export const WAITLIST_REFERRAL_BOOST = 5;

/** How long a confirmation link stays valid, in hours. */
export const WAITLIST_CONFIRMATION_TTL_HOURS = 48;

/** Safety cap on how many sections/items one page can render. */
export const WAITLIST_MAX_SECTIONS = 10;
export const WAITLIST_MAX_SECTION_ITEMS = 8;

/** Most signup-form fields one waitlist can hold. */
export const WAITLIST_MAX_FIELDS = 12;

/** Safety cap on how many pages a signup flow can hold. */
export const WAITLIST_MAX_FLOW_PAGES = 10;

/** Largest hard signup cap a waitlist can hold. */
export const WAITLIST_MAX_SIGNUPS_LIMIT = 1_000_000;

/** Longest custom domain the editor accepts. */
export const WAITLIST_MAX_DOMAIN = 120;

/** Fallback accent when a workspace has no brand colour to inherit. */
export const DEFAULT_WAITLIST_ACCENT = "#2E933C";

export const ACCENT_SWATCHES = [
  "#2E933C",
  "#0f172a",
  "#2563eb",
  "#0f766e",
  "#7c3aed",
  "#be123c",
  "#a16207",
  "#15803d",
] as const;

export function slugifyWaitlistName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return base || "waitlist";
}

/** Expands three-digit shorthand to a lowercase six-digit hex colour. */
export function normalizeWaitlistHex(value: unknown): string | null {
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

export function newWaitlistSectionId(): string {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function newWaitlistFlowPageId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function defaultWaitlistFlow(): WaitlistFlow {
  return { enabled: false, pages: [], progress: "bar", backButton: true };
}

export function defaultWaitlistFlowPage(
  kind: WaitlistFlowPageKind = "question",
): WaitlistFlowPage {
  return {
    id: newWaitlistFlowPageId(),
    kind,
    eyebrow: "",
    title: "",
    body: "",
    fieldKeys: [],
    ctaLabel: "",
    note: "",
    optional: false,
  };
}

export function defaultWaitlistSection(
  type: WaitlistSectionType,
  id: string = newWaitlistSectionId(),
): WaitlistSection {
  const base: WaitlistSection = {
    id,
    type,
    heading: "",
    body: "",
    attribution: "",
    role: "",
    items: [],
  };
  if (type === "text") {
    base.heading = "Why now";
    base.body =
      "Add a short paragraph that gives people the context, what you are building, who it is for, and why joining early is worth it.";
  }
  if (type === "features") {
    base.heading = "What you get";
    base.items = [
      { title: "Early access", body: "Get in before the public launch and help shape what ships." },
      { title: "Founding pricing", body: "Lock in a discount that stays with your account." },
      { title: "A direct line", body: "Share feedback straight with the team building the product." },
    ];
  }
  if (type === "steps") {
    base.heading = "How it works";
    base.items = [
      { title: "Join the list", body: "Leave your email and confirm it with one click." },
      { title: "Share your link", body: "Every confirmed referral moves you five spots up the list." },
      { title: "Get your invite", body: "We open access in batches, earliest positions first." },
    ];
  }
  if (type === "stats") {
    base.items = [
      { title: "Your metric", body: "what it measures" },
      { title: "Your metric", body: "what it measures" },
      { title: "Your metric", body: "what it measures" },
    ];
  }
  if (type === "testimonials") {
    base.items = [
      {
        title: "Customer name",
        role: "Role, Company",
        body: "Add a short quote about what changed for them after joining.",
      },
      {
        title: "Customer name",
        role: "Role, Company",
        body: "Add a short quote about what changed for them after joining.",
      },
      {
        title: "Customer name",
        role: "Role, Company",
        body: "Add a short quote about what changed for them after joining.",
      },
    ];
  }
  if (type === "image") {
    base.heading = "Built for the way you work";
    base.body =
      "Add a short line about the product, then drop in a screenshot or illustration on the right.";
    base.imageUrl = "";
  }
  if (type === "footer") {
    base.heading = "© {{year}} {{brand_name}}";
    base.items = [
      { title: "Twitter", body: "https://x.com/yourhandle" },
      { title: "Contact", body: "mailto:hello@example.com" },
    ];
  }
  if (type === "cta") {
    base.heading = "Ready to join?";
    base.body = "Grab your spot before the next batch of invites goes out.";
  }
  if (type === "faq") {
    base.heading = "Common questions";
    base.items = [
      { title: "When do invites go out?", body: "In small batches, starting with the earliest signups." },
      { title: "Is it free to join?", body: "Yes. Joining costs nothing and you can leave the list at any time." },
      { title: "What happens after I join?", body: "You get one email when your spot is ready. Nothing else." },
    ];
  }
  if (type === "quote") {
    base.body = "Add a quote from an early member, what changed for them after they joined.";
    base.attribution = "Customer name";
    base.role = "Role, Company";
  }
  return base;
}

/** Split keeps a section below the hero; this id marks the seeded one. */
export const WAITLIST_SPLIT_SECTION_ID = "how-it-works";

/** The "How it works" waitlist-flow section every Split page starts with. */
export function defaultSplitSection(): WaitlistSection {
  return defaultWaitlistSection("steps", WAITLIST_SPLIT_SECTION_ID);
}

export function defaultWaitlistConfig(template: WaitlistTemplate = "round"): WaitlistConfig {
  return {
    template,
    brand: {
      name: "",
      logoUrl: null,
      background: null,
      accent: DEFAULT_WAITLIST_ACCENT,
      button: null,
      colors: {},
      theme: "light",
      font: "inter",
      bodyFont: "inter",
      headingWeight: "medium",
      radius: "soft",
      align: "left",
    },
    content: {
      eyebrow: "Private beta",
      headline: "Get early access",
      subheadline:
        "We are opening access in small batches. Join the list and we will send your invite as soon as your spot comes up.",
      ctaLabel: "Request access",
      note: "No spam. One email when your invite is ready.",
      heroImageUrl: null,
    },
    sections: template === "launch" ? [defaultSplitSection()] : [],
    flow: defaultWaitlistFlow(),
    form: {
      fields: [
        { key: "name", label: "Full name", type: "text", required: false, placeholder: "Your name" },
        { key: "email", label: "Work email", type: "email", required: true, placeholder: "you@company.com" },
      ],
      showCount: true,
    },
    success: {
      headline: "You're on the list",
      body: "Your spot is saved. Share your link to move up the list.",
      showReferral: true,
    },
    custom: {
      html: DEFAULT_CUSTOM_HTML,
      css: DEFAULT_CUSTOM_CSS,
      successHtml: DEFAULT_CUSTOM_SUCCESS_HTML,
    },
    customDomain: "",
  };
}

export function waitlistConfigWithBrand(
  template: WaitlistTemplate,
  brandName: string,
): WaitlistConfig {
  const config = defaultWaitlistConfig(template);
  config.brand.name = brandName;
  return config;
}

/**
 * Converts the current single-page form into a flow. The seeded page holds
 * every field and no copy, so Classic and Split look unchanged until the maker
 * adds pages or edits the page copy.
 */
export function seedWaitlistFlow(config: WaitlistConfig): WaitlistFlow {
  return {
    enabled: true,
    pages: [
      {
        id: "page-1",
        kind: "final",
        eyebrow: "",
        title: "",
        body: "",
        fieldKeys: config.form.fields.map((field) => field.key),
        ctaLabel: "",
        note: "",
        optional: false,
      },
    ],
    progress: "bar",
    backButton: true,
  };
}

function normalizeWaitlistFlow(
  raw: unknown,
  fields: WaitlistField[],
  template: WaitlistTemplate,
): WaitlistFlow {
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<WaitlistFlow>;
  const validKeys = new Set(fields.map((field) => field.key));
  const used = new Set<string>();
  const ids = new Set<string>();

  const uniquePageId = (value: unknown, index: number): string => {
    const base =
      String(value ?? "")
        .trim()
        .toLowerCase()
        .slice(0, 40)
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "") || `page-${index + 1}`;
    let id = base;
    let suffix = 2;
    while (ids.has(id)) {
      const tail = `-${suffix++}`;
      id = `${base.slice(0, 40 - tail.length)}${tail}`;
    }
    ids.add(id);
    return id;
  };

  const pages: WaitlistFlowPage[] = [];
  const rawPages = Array.isArray(source.pages)
    ? source.pages.slice(0, WAITLIST_MAX_FLOW_PAGES)
    : [];

  rawPages.forEach((rawPage, index) => {
    const page = (rawPage && typeof rawPage === "object" ? rawPage : {}) as Partial<WaitlistFlowPage>;
    const kind = (WAITLIST_FLOW_PAGE_KINDS as readonly string[]).includes(String(page.kind))
      ? (page.kind as WaitlistFlowPageKind)
      : "question";
    const fieldKeys: string[] = [];
    if (Array.isArray(page.fieldKeys)) {
      for (const value of page.fieldKeys) {
        const key = String(value ?? "");
        if (!validKeys.has(key) || used.has(key) || fieldKeys.length >= WAITLIST_MAX_FIELDS) continue;
        used.add(key);
        fieldKeys.push(key);
      }
    }
    pages.push({
      id: uniquePageId(page.id, index),
      kind,
      eyebrow: String(page.eyebrow ?? "").slice(0, 60),
      title: String(page.title ?? "").slice(0, 140),
      body: String(page.body ?? "").slice(0, 400),
      imageUrl: String(page.imageUrl ?? "").slice(0, 400),
      fieldKeys,
      ctaLabel: String(page.ctaLabel ?? "").slice(0, 40),
      note: String(page.note ?? "").slice(0, 200),
      optional: page.optional === true,
    });
  });

  // Every field must render somewhere or a required question could be skipped
  // without an answer. Only an enabled flow needs that guarantee; a disabled
  // flow keeps its pages untouched for the next time it is switched on.
  const enabled = source.enabled === true && template !== "custom";
  if (enabled) {
    const unplaced = fields.map((field) => field.key).filter((key) => !used.has(key));
    for (const key of unplaced) {
      let target: WaitlistFlowPage | undefined = pages[pages.length - 1];
      if (!target || target.fieldKeys.length >= WAITLIST_MAX_FIELDS) {
        if (pages.length >= WAITLIST_MAX_FLOW_PAGES) break;
        target = {
          id: uniquePageId(undefined, pages.length),
          kind: "question",
          eyebrow: "",
          title: "",
          body: "",
          imageUrl: "",
          fieldKeys: [],
          ctaLabel: "",
          note: "",
          optional: false,
        };
        pages.push(target);
      }
      target.fieldKeys.push(key);
      used.add(key);
    }
  }

  const progress = (WAITLIST_FLOW_PROGRESS as readonly string[]).includes(String(source.progress))
    ? (source.progress as WaitlistFlowProgress)
    : "bar";

  return {
    enabled,
    pages,
    progress,
    backButton: source.backButton !== false,
  };
}

function normalizeWaitlistSection(raw: unknown, index: number): WaitlistSection {
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<WaitlistSection>;
  const requested = typeof source.type === "string" ? source.type : "";
  const resolved = LEGACY_WAITLIST_SECTION_TYPES[requested] ?? requested;
  const type = (WAITLIST_SECTION_TYPES as readonly string[]).includes(resolved)
    ? (resolved as WaitlistSectionType)
    : "text";
  const items = Array.isArray(source.items)
    ? source.items
        .slice(0, WAITLIST_MAX_SECTION_ITEMS)
        .map((item) => ({
          title: String(item?.title ?? "").slice(0, 90),
          body: String(item?.body ?? "").slice(0, 400),
          role: String(item?.role ?? "").slice(0, 80),
        }))
    : [];
  return {
    id: String(source.id || `section-${index}`).slice(0, 40),
    type,
    heading: String(source.heading ?? "").slice(0, 90),
    body: String(source.body ?? "").slice(0, 600),
    attribution: String(source.attribution ?? "").slice(0, 80),
    role: String(source.role ?? "").slice(0, 80),
    imageUrl: String(source.imageUrl ?? "").slice(0, 400),
    items,
  };
}

/**
 * Merges a stored (possibly partial or legacy) config onto the defaults for
 * its template. Safe to call with an empty object.
 */
export function normalizeWaitlistConfig(
  raw: unknown,
  template: WaitlistTemplate,
  fallbackBrandName = "",
): WaitlistConfig {
  const base = defaultWaitlistConfig(template);
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<WaitlistConfig>;
  const brand = { ...base.brand, ...(source.brand ?? {}) };
  if (!brand.name) brand.name = fallbackBrandName;
  brand.accent = normalizeWaitlistHex(brand.accent) ?? base.brand.accent;
  brand.background = normalizeWaitlistHex(brand.background);
  brand.button = normalizeWaitlistHex(brand.button);
  const colors =
    brand.colors && typeof brand.colors === "object" && !Array.isArray(brand.colors)
      ? brand.colors
      : {};
  brand.colors = Object.fromEntries(
    Object.entries(colors).flatMap(([target, raw]) => {
      const allowed =
        (WAITLIST_CUSTOM_COLOR_TARGETS as readonly string[]).includes(target) ||
        /^section:[a-z0-9-]+:[a-z-]+$/i.test(target);
      const value = allowed ? normalizeWaitlistHex(raw) : null;
      return value ? [[target, value]] : [];
    }),
  );
  brand.font = normalizeWaitlistFont(brand.font);
  brand.bodyFont = normalizeWaitlistFont(brand.bodyFont);
  brand.headingWeight = brand.headingWeight === "semibold" ? "semibold" : "medium";
  const form = { ...base.form, ...(source.form ?? {}) };
  const fields = Array.isArray(form.fields) && form.fields.length > 0 ? form.fields : base.form.fields;
  const flow = normalizeWaitlistFlow(source.flow, fields, template);
  const sections = Array.isArray(source.sections)
    ? source.sections.slice(0, WAITLIST_MAX_SECTIONS).map(normalizeWaitlistSection)
    : [];
  // Split always keeps one section below the hero; seed the waitlist flow for
  // stored configs that predate the layout or had their sections cleared.
  if (
    template === "launch" &&
    sections.length < WAITLIST_MAX_SECTIONS &&
    !sections.some((section) => section.type !== "footer")
  ) {
    sections.unshift(defaultSplitSection());
  }
  return {
    template,
    brand,
    content: { ...base.content, ...(source.content ?? {}) },
    sections,
    flow,
    form: { ...form, fields },
    success: { ...base.success, ...(source.success ?? {}) },
    custom: { ...base.custom, ...(source.custom ?? {}) },
    customDomain: normalizeCustomHostname(source.customDomain),
  };
}

/* ── Validation ─────────────────────────────────────────────────────────── */

const fieldKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/, "Field keys use lowercase letters, numbers and underscores");

const waitlistFieldSchema = z.object({
  key: fieldKeySchema,
  label: z.string().trim().min(1).max(60),
  type: z.enum(WAITLIST_FIELD_TYPES),
  required: z.boolean(),
  placeholder: z.string().max(120).optional(),
  options: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
});

const hexSchema = z
  .string()
  .regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Use a 3 or 6-digit hex colour")
  .transform((value) => normalizeWaitlistHex(value) ?? value);

const waitlistSectionItemSchema = z.object({
  title: z.string().trim().max(90),
  body: z.string().max(400),
  role: z.string().max(80).optional(),
});

const waitlistSectionSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9-]+$/i, "Section ids use letters, numbers and hyphens"),
  type: z.enum(WAITLIST_SECTION_TYPES),
  heading: z.string().max(90),
  body: z.string().max(600),
  attribution: z.string().max(80),
  role: z.string().max(80),
  imageUrl: z.string().max(400).optional(),
  items: z.array(waitlistSectionItemSchema).max(WAITLIST_MAX_SECTION_ITEMS),
});

const waitlistFlowPageSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9-]+$/i, "Page ids use letters, numbers and hyphens"),
  kind: z.enum(WAITLIST_FLOW_PAGE_KINDS).optional().default("question"),
  eyebrow: z.string().max(60),
  title: z.string().max(140),
  body: z.string().max(400),
  imageUrl: z.string().max(400).optional(),
  fieldKeys: z.array(fieldKeySchema).max(WAITLIST_MAX_FIELDS),
  ctaLabel: z.string().max(40).optional(),
  note: z.string().max(200).optional(),
  optional: z.boolean().optional(),
});

const waitlistFlowSchema = z.object({
  enabled: z.boolean(),
  pages: z.array(waitlistFlowPageSchema).max(WAITLIST_MAX_FLOW_PAGES),
  progress: z.enum(WAITLIST_FLOW_PROGRESS),
  backButton: z.boolean(),
});

/** Accepts retired template ids from older clients and normalizes them. */
export const waitlistTemplateSchema = z.preprocess(
  (value) => normalizeWaitlistTemplate(value),
  z.enum(WAITLIST_TEMPLATES),
);

export const waitlistConfigSchema = z.object({
  template: waitlistTemplateSchema,
  brand: z.object({
    name: z.string().trim().max(60),
    logoUrl: z.string().max(400).nullable(),
    background: hexSchema.nullable().optional(),
    accent: hexSchema,
    button: hexSchema.nullable().optional(),
    colors: z.record(z.string(), hexSchema).optional(),
    theme: z.enum(["light", "dark"]),
    font: z.enum(WAITLIST_FONTS),
    bodyFont: z.enum(WAITLIST_FONTS).optional(),
    headingWeight: z.enum(WAITLIST_HEADING_WEIGHTS).optional(),
    radius: z.enum(WAITLIST_RADII).optional(),
    align: z.enum(WAITLIST_ALIGNMENTS).optional(),
  }),
  content: z.object({
    eyebrow: z.string().max(60),
    headline: z.string().max(140),
    subheadline: z.string().max(400),
    ctaLabel: z.string().max(40),
    note: z.string().max(200),
    heroImageUrl: z.string().max(400).nullable().optional(),
  }),
  sections: z.array(waitlistSectionSchema).max(WAITLIST_MAX_SECTIONS).optional().default([]),
  flow: waitlistFlowSchema
    .optional()
    .default(
      (): WaitlistFlow => ({ enabled: false, pages: [], progress: "bar", backButton: true }),
    ),
  form: z
    .object({
      fields: z.array(waitlistFieldSchema).min(1).max(WAITLIST_MAX_FIELDS),
      showCount: z.boolean(),
    })
    .superRefine((form, ctx) => {
      const seen = new Set<string>();
      for (const field of form.fields) {
        if (seen.has(field.key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["fields"],
            message: `Duplicate field variable "${field.key}"`,
          });
          return;
        }
        seen.add(field.key);
      }
    }),
  success: z.object({
    headline: z.string().max(80),
    body: z.string().max(300),
    showReferral: z.boolean(),
  }),
  custom: z.object({
    html: z.string().max(60_000),
    css: z.string().max(20_000),
    successHtml: z.string().max(30_000),
  }),
  customDomain: z.string().max(WAITLIST_MAX_DOMAIN).optional(),
});

/** Hero copy a connector may set when creating a waitlist. */
const waitlistContentPatchSchema = z
  .object({
    eyebrow: z.string().max(60),
    headline: z.string().max(140),
    subheadline: z.string().max(400),
    ctaLabel: z.string().max(40),
    note: z.string().max(200),
  })
  .partial();

/** Simplified section shape for connectors; ids and empty fields are filled in. */
const connectorSectionSchema = z.object({
  type: z.enum(WAITLIST_SECTION_TYPES).optional().default("text"),
  heading: z.string().trim().max(90).optional().default(""),
  body: z.string().max(600).optional().default(""),
  items: z
    .array(
      z.object({
        title: z.string().trim().max(90),
        body: z.string().max(400).optional().default(""),
        role: z.string().max(80).optional(),
      }),
    )
    .max(WAITLIST_MAX_SECTION_ITEMS)
    .optional()
    .default([]),
});

/** Simplified signup-field shape for connectors. */
const connectorFieldSchema = z.object({
  key: fieldKeySchema,
  label: z.string().trim().min(1).max(60),
  type: z.enum(WAITLIST_FIELD_TYPES).optional().default("text"),
  required: z.boolean().optional().default(false),
  placeholder: z.string().max(120).optional(),
  options: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
});

const connectorFieldsSchema = z
  .array(connectorFieldSchema)
  .min(1)
  .max(WAITLIST_MAX_FIELDS)
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    for (const field of fields) {
      if (seen.has(field.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fields"],
          message: `Duplicate field variable "${field.key}"`,
        });
        return;
      }
      seen.add(field.key);
    }
  });

export type ConnectorWaitlistSection = z.infer<typeof connectorSectionSchema>;
export type ConnectorWaitlistField = z.infer<typeof connectorFieldSchema>;

/** Expands connector sections into the stored section shape. */
export function connectorWaitlistSections(
  sections: ConnectorWaitlistSection[],
): WaitlistSection[] {
  return sections.map((section, index) => ({
    id: `section-${index + 1}`,
    type: section.type,
    heading: section.heading,
    body: section.body,
    attribution: "",
    role: "",
    items: section.items.map((item) => ({
      title: item.title,
      body: item.body,
      role: item.role,
    })),
  }));
}

/** Normalises connector fields and guarantees a required email field. */
export function connectorWaitlistFields(fields: ConnectorWaitlistField[]): WaitlistField[] {
  const normalised: WaitlistField[] = fields.map((field) => ({
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
    placeholder: field.placeholder,
    options: field.options,
  }));
  for (const field of normalised) {
    if (field.key === "email") {
      field.type = "email";
      field.required = true;
      field.label = field.label || "Email";
    }
  }
  if (!normalised.some((field) => field.key === "email")) {
    normalised.unshift({
      key: "email",
      label: "Email",
      type: "email",
      required: true,
      placeholder: "you@example.com",
    });
  }
  return normalised;
}

export const createWaitlistSchema = z.object({
  projectId: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slugs use lowercase letters, numbers and hyphens")
    .optional(),
  template: waitlistTemplateSchema.default("round"),
  /** A complete draft, used by Arc Create. Validated and normalised on write. */
  config: waitlistConfigSchema.optional(),
  /** Optional connector-friendly overrides applied on top of the template defaults. */
  content: waitlistContentPatchSchema.optional(),
  sections: z.array(connectorSectionSchema).max(WAITLIST_MAX_SECTIONS).optional(),
  fields: connectorFieldsSchema.optional(),
});

export const updateWaitlistSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slugs use lowercase letters, numbers and hyphens")
    .optional(),
  template: waitlistTemplateSchema.optional(),
  /** Null removes the cap; a positive value pauses the list when it is reached. */
  maxSignups: z.number().int().min(1).max(WAITLIST_MAX_SIGNUPS_LIMIT).nullable().optional(),
  config: waitlistConfigSchema.optional(),
});

export const subscribeSchema = z.object({
  values: z.record(z.string().max(2000)),
  ref: z.string().trim().max(24).optional().nullable(),
  /** Hidden field, bots fill it, humans never see it. */
  company_website: z.string().max(200).optional(),
});

/* ── Pipeline contracts ─────────────────────────────────────────────────── */

export type WaitlistJoinState = "pending" | "confirmed" | "unsubscribed";

/** Public subscribe response. Emails are never disclosed, the caller only
 *  learns that a confirmation is on its way. */
export type WaitlistSubscribeResult = {
  /** False when the address was confirmed immediately (no mail transport). */
  pending: boolean;
  message: string;
  subscriberCount: number;
  /** True when this email was already on the list. */
  existing?: boolean;
  /** True when the address was already confirmed, so nothing was sent. */
  duplicate?: boolean;
  /** False when no email provider is configured, the API still accepts the signup. */
  emailSent?: boolean;
  /** Present when the signup was confirmed without the email step. */
  position?: number;
  referralCode?: string;
  referralUrl?: string;
};

export type WaitlistConfirmCommunityResult = {
  name: string;
  slug: string;
  /** Workspace slug, so the page can build the canonical workspace-site URL. */
  workspaceSlug: string;
  /** `approved` = instant access; `pending` = waiting on review or launch. */
  status: "approved" | "pending";
  approval: CommunityApproval;
};

/** Rewards shown to a subscriber after they confirm. */
export type WaitlistConfirmRewards = {
  rewards: Reward[];
  referralCount: number;
};

export type WaitlistConfirmResult = {
  position: number;
  effectivePosition: number;
  referrals: number;
  referralCode: string;
  referralUrl: string;
  subscriberCount: number;
  brandName: string;
  alreadyConfirmed?: boolean;
  /** Present when the waitlist feeds a published community. */
  community?: WaitlistConfirmCommunityResult;
  /** Present when the workspace has launched referral rewards. */
  rewards?: WaitlistConfirmRewards;
};

/**
 * Copy for the post-verification page. Instant community access must read as
 * "you're in", a launch-gated signup reads as saved until launch, and a manual
 * application reads as waiting. The waitlist-only case never promises community
 * access it does not have.
 */
export function waitlistConfirmationCopy(
  result: Pick<WaitlistConfirmResult, "community" | "alreadyConfirmed" | "brandName">,
): { title: string; body: string } {
  const community = result.community;
  if (community?.status === "approved") {
    return {
      title: "You're on the list",
      body: `Your email is verified and your membership is active for ${community.name}. We've emailed your sign-in details and referral link.`,
    };
  }
  if (community?.status === "pending") {
    if (community.approval === "on_launch") {
      return {
        title: result.alreadyConfirmed ? "Your spot is still saved" : "You're on the list",
        body: `Your email is verified and your spot is saved. ${community.name} opens access when it launches, and we'll email your sign-in details then.`,
      };
    }
    if (community.approval === "manual") {
      return {
        title: result.alreadyConfirmed
          ? "Your application is still in review"
          : "Your application has been submitted",
        body: `Your email is verified and your application to ${community.name} is in. We'll email you as soon as there's a decision.`,
      };
    }
    return {
      title: result.alreadyConfirmed ? "Your spot is still saved" : "You're on the list",
      body: `Your email is verified and your spot is saved. ${community.name} is not open to waitlist members yet, and we'll email your sign-in details when it is.`,
    };
  }
  return {
    title: result.alreadyConfirmed ? "You're already verified" : "You're on the list",
    body: result.alreadyConfirmed
      ? "Your email is verified and your spot is saved."
      : "Your email is verified and your spot is saved. Share your referral link to move up the list.",
  };
}

export type WaitlistUnsubscribeResult = {
  message: string;
  brandName: string;
  alreadyUnsubscribed?: boolean;
};

/* ── Tokens ─────────────────────────────────────────────────────────────── */

/**
 * Variables available to copy fields and to the custom template. Text tokens
 * are replaced with escaped values; structural tokens render form controls.
 */
export const WAITLIST_TEXT_TOKENS = [
  "brand_name",
  "headline",
  "subheadline",
  "eyebrow",
  "cta_label",
  "note",
  "subscriber_count",
  "year",
] as const;

export const WAITLIST_STRUCTURAL_TOKENS = ["form", "success"] as const;

export function waitlistFieldToken(key: string): string {
  return `field:${key}`;
}

/** Escapes a value for safe substitution into an HTML template. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Perceived luminance of a #rrggbb colour (0–1). */
export { contrastTextFor, hexLuminance, watermarkTextFor } from "./color";

/* ── Default custom template ────────────────────────────────────────────── */

const DEFAULT_CUSTOM_HTML = `<div class="wl-page">
  <header class="wl-top">
    <span class="wl-mark">{{brand_name}}</span>
    <span class="wl-tag">{{eyebrow}}</span>
  </header>

  <main class="wl-main">
    <h1>{{headline}}</h1>
    <p class="wl-sub">{{subheadline}}</p>

    {{form}}

    <p class="wl-note">{{note}}</p>
    <p class="wl-count"><span>{{subscriber_count}}</span> people already waiting</p>
  </main>

  <footer class="wl-foot">
    <span>&copy; {{year}} {{brand_name}}</span>
  </footer>
</div>`;

const DEFAULT_CUSTOM_CSS = `/* This stylesheet is scoped to your page only. */
.wl-page {
  min-height: 100vh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-width: 640px;
  margin: 0 auto;
  padding: 32px;
  background: var(--wl-bg);
  color: var(--wl-fg);
  font-family: Inter, ui-sans-serif, system-ui, sans-serif;
}
.wl-top { display: flex; justify-content: space-between; align-items: baseline; }
.wl-mark { font-size: 15px; font-weight: 600; letter-spacing: -0.02em; }
.wl-tag { font-size: 12px; letter-spacing: 0.01em; color: var(--wl-muted); }
.wl-main { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 16px; }
h1 { font-size: 44px; line-height: 1.05; letter-spacing: -0.03em; font-weight: 500; margin: 0; }
.wl-sub { font-size: 15px; line-height: 1.6; margin: 0; max-width: 46ch; color: var(--wl-muted); }
.wl-note { font-size: 12px; margin: 0; color: var(--wl-muted); }
.wl-count { font-size: 12px; margin: 24px 0 0; color: var(--wl-faint); }
.wl-position { font-size: 40px; font-weight: 500; letter-spacing: -0.03em; margin: 0; }
.wl-referral { margin-top: 20px; }
.wl-link { display: inline-block; margin-top: 4px; padding: 8px 10px; border: 1px solid var(--wl-border); border-radius: 6px; background: var(--wl-field); font-size: 13px; word-break: break-all; }
.wl-actions { display: flex; gap: 8px; margin-top: 12px; }
.wl-foot { border-top: 1px solid var(--wl-hairline); padding-top: 16px; font-size: 12px; color: var(--wl-faint); }
@media (max-width: 560px) {
  h1 { font-size: 34px; }
}`;

const DEFAULT_CUSTOM_SUCCESS_HTML = `<div class="wl-page">
  <header class="wl-top">
    <span class="wl-mark">{{brand_name}}</span>
    <span class="wl-tag">{{eyebrow}}</span>
  </header>

  <main class="wl-main">
    <h1>{{success_headline}}</h1>
    <p class="wl-sub">{{success_body}}</p>

    <p class="wl-count">Your position</p>
    <p class="wl-position">#{{position}}</p>

    <div class="wl-referral" data-wl-referral>
      <p class="wl-count">Your referral link</p>
      <code class="wl-link">{{referral_url}}</code>
    </div>
  </main>

  <footer class="wl-foot">
    <span>&copy; {{year}} {{brand_name}}</span>
  </footer>
</div>`;
