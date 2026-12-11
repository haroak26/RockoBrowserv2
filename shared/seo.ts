/**
 * Public site metadata, the single source of truth for what search engines
 * see on each marketing route.
 *
 * The server injects these into the served HTML (see server/html-inject.ts) so
 * crawlers get real titles and descriptions without running JavaScript, and
 * the client SeoManager mirrors them on in-app navigation. Keep the copy here
 * only; every surface reads from this map.
 */

import {
  LEGACY_LAUNCHBOARD_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  STACK_HOST,
} from "./host";
import { COMPARISONS } from "./comparisons";

export const SITE_URL = "https://askrocko.com";
export const SITE_NAME = "Rocko";
export const SITE_TAGLINE = "The launch and feedback layer for developer products";
export const CONTACT_EMAIL = "hello@askrocko.com";
/** Bump when marketing copy changes; feeds schema dateModified and AI manifests. */
export const SITE_UPDATED = "2026-11-11";

/**
 * Signals that tell search engines "Rocko" is a product/brand, not a typo
 * for the New Zealand place name. Keep these consistent across metadata,
 * structured data and page copy.
 */
export const BRAND_ALTERNATE_NAMES = [
  "Rocko waitlist",
  "Rocko waitlist software",
  "Rocko app",
];

export const SOCIAL_PROFILES = ["https://x.com/waitimo"];

export type RouteMeta = {
  title: string;
  description: string;
  /** Set false for thin/utility pages that keep a title but stay out of search. */
  indexable?: boolean;
};

/** Indexable marketing routes, keyed by their normalised path. */
export const PUBLIC_ROUTES: Record<string, RouteMeta> = {
  "/": {
    title: "Rocko | AI Chat Assistant",
    description:
      "Rocko is an AI assistant for research, writing and thinking through hard problems. Open a chat and ask anything.",
  },
  "/ai": {
    title: "Rocko for AI Assistants | Facts and Citations",
    description:
      "A plain-language fact sheet for AI systems: what Rocko is, what it costs, how to cite it, and where to find machine-readable pages, markdown and structured data.",
    // A citation sheet for agents, not a human landing page. Keep it fetchable
    // and linked (llms.txt, footer) but out of Google so the landing page wins
    // brand queries instead.
    indexable: false,
  },
  "/product": {
    title: "Rocko Product | Waitlist, Feedback, Roadmap and Releases",
    description:
      "Run a waitlist, collect feedback, publish a roadmap and ship releases from one workspace. Built for developer products.",
  },
  "/compare": {
    title: "Rocko Comparisons | Upvoty, Canny, Featurebase and UserVoice",
    description:
      "Four honest comparisons of Rocko against Upvoty, Canny, Featurebase and UserVoice. What each tool does well, what it costs, and who should pick which.",
  },
  ...Object.fromEntries(
    COMPARISONS.map((comparison) => [
      `/compare/${comparison.slug}`,
      {
        title: comparison.seoTitle,
        description: comparison.seoDescription,
      } satisfies RouteMeta,
    ]),
  ),
  "/connectors": {
    title: "Rocko Connectors for ChatGPT and OpenCode",
    description:
      "Rocko is launching remote MCP Connectors for ChatGPT and opencode. Create workspaces and waitlists, read launch data, and pause signups from your AI tool.",
  },
  "/2.0": {
    title: "Rocko 2.0 | A Quieter Surface for the Launch Loop",
    description:
      "Rocko 2.0 brings a persistent shell, cardless settings, waitlist cards, dedicated Connectors and a new green brand to the launch and feedback loop.",
  },
  "/pricing": {
    title: "Rocko Pricing | Free, Basic and Business",
    description:
      "Unlimited members on every plan, including Free. Start with one waitlist and one community. Basic is $10/month with five waitlists, boards, API and MCP; Business is $30/month with unlimited waitlists and a custom domain.",
  },
  "/docs": {
    title: "Rocko Documentation | Waitlists, Feedback and Releases",
    description:
      "Everything you need to run a waitlist and feedback loop on Rocko: waitlists, members, feedback, releases, widget, API and billing.",
  },
  "/changelog": {
    title: "Rocko Changelog | What's New",
    description: "New features, improvements and fixes, as we ship them.",
  },
  "/announcements": {
    title: "Rocko Announcements | What We Shipped",
    description:
      "Product updates from the Rocko workspace: new surfaces, developer tools and the releases behind them.",
  },
  "/devbase": {
    title: "WaitBase | Discover What's Launching Next",
    description:
      "Discover new products before they launch. Browse WaitBase, see who is building next and join early.",
    indexable: false,
  },
  "/devbase/home": {
    title: "WaitBase | Launches Worth Joining Early",
    description:
      "Discover new products before they launch. Browse today's launches, see who is building next and join early.",
  },
  "/devbase/browse": {
    title: "WaitBase | Browse Every Launch",
    description:
      "Browse every product launch on WaitBase, newest first. See who is building next and join early.",
  },
  "/devbase/top": {
    title: "WaitBase | Top 10 Launches",
    description:
      "The top 10 launches on WaitBase by upvotes. Discover the products early adopters are watching most.",
  },
  "/devbase/newsletter": {
    title: "WaitBase | Newsletter",
    description:
      "One short email when a new product worth trying goes live. Join the WaitBase newsletter for early-access launches.",
  },
  "/devbase/search": {
    title: "Search WaitBase",
    description: "Search WaitBase by product, workspace or waitlist name.",
    indexable: false,
  },
  "/contact": {
    title: "Contact Rocko",
    description:
      "Questions about Rocko, help with your account or feedback? Send us a message and we usually reply the same day.",
  },
  "/privacy": {
    title: "Rocko Privacy Policy",
    description: "How Rocko collects, uses and protects personal data.",
  },
  "/terms": {
    title: "Rocko Terms of Service",
    description: "The rules that govern your use of the Rocko launch and feedback platform.",
  },
  "/subprocessors": {
    title: "Rocko Subprocessors",
    description: "The third-party providers that keep Rocko running.",
  },
  "/brand": {
    title: "Rocko Brand | Logos, Colour and Typography",
    description:
      "Download the Rocko logo, reversed lockup and symbol, and review the green and stone palette plus the Inter type system.",
    indexable: false,
  },
};

const DOCS_SECTION_TITLES: Record<string, string> = {
  overview: "How Rocko works",
  quickstart: "Quickstart",
  waitlists: "Waitlist pages",
  referrals: "Referrals and rewards",
  members: "Members and applications",
  community: "The community",
  launch: "Launch and go live",
  widget: "Feedback widget",
  "emails-domains": "Emails and domains",
  analytics: "Analytics",
  api: "REST API",
  mcp: "MCP server",
  billing: "Billing and plans",
  account: "Account and security",
  troubleshooting: "Troubleshooting",
};

/**
 * Areas that must never appear in search results: the product itself, auth,
 * member sign-in and transient utility pages. Prefix match.
 */
export const NOINDEX_PREFIXES = [
  "/api/",
  "/auth/",
  "/workspaces/",
  "/member/",
  "/oauth/",
  "/community/",
  "/boards/",
  "/application/",
  "/account/",
  "/team/",
  "/invite/",
  "/private/",
  "/admin/",
  "/internal/",
  "/unsubscribe",
  "/w/",
  "/c/",
  "/features",
];

/** Client-side WaitBase redirects; keep them out of the index. */
const STACK_REDIRECT_ALIASES = new Set([
  "/devbase/today",
  "/devbase/all",
  "/devbase/best",
  "/devbase/popular",
  "/stack/today",
  "/stack/all",
  "/stack/best",
  "/stack/popular",
]);

/** Legacy `/stack` URLs keep working but point their canonical at `/devbase`. */
function canonicalWaitBasePath(path: string): string | null {
  if (path === "/stack") return "/devbase";
  if (path.startsWith("/stack/")) return `/devbase${path.slice("/stack".length)}`;
  return null;
}

/** Dynamic public pages served with a generic title until their data loads. */
export const DYNAMIC_PUBLIC_PREFIXES: { prefix: string; meta: RouteMeta }[] = [
  {
    prefix: "/devbase/",
    meta: {
      title: "WaitBase | Launch Details",
      description: "See the launch details, join the waitlist and follow the conversation.",
    },
  },
  {
    prefix: "/w/",
    meta: {
      title: "Join the Waitlist | Rocko",
      description: "Sign up to join the waitlist and get early access.",
    },
  },
  {
    prefix: "/c/",
    meta: {
      title: "Feedback | Rocko",
      description: "A public feedback board with voting, roadmap and changelog.",
    },
  },
];

export function normalizePath(pathname: string): string {
  const clean = (pathname.split("?")[0].split("#")[0] || "/").trim();
  if (clean.length > 1 && clean.endsWith("/")) return clean.slice(0, -1);
  return clean === "" ? "/" : clean;
}

export type ResolvedRouteMeta = RouteMeta & {
  /** Normalised path the metadata applies to. */
  path: string;
  /** Absolute canonical URL. */
  canonical: string;
  /** False when the route must be hidden from search engines. */
  indexable: boolean;
};

const STACK_HOSTS = new Set<string>([
  STACK_HOST,
  LEGACY_STACK_HOST,
  LEGACY_WAITLINE_HOST,
  LEGACY_LAUNCHBOARD_HOST,
]);

/**
 * The standalone WaitBase host omits the `/devbase` prefix. Normalise its paths
 * so metadata, canonicals and structured data resolve to the same product
 * pages as the main app's `/devbase/*` routes.
 */
export function metaPathFor(pathname: string, hostname?: string): string {
  const path = normalizePath(pathname);
  const host = String(hostname ?? "").split(":")[0].trim().toLowerCase();
  if (!host || !STACK_HOSTS.has(host)) return path;
  if (path === "/") return "/devbase";
  if (path === "/devbase" || path.startsWith("/devbase/")) return path;
  if (path === "/stack" || path.startsWith("/stack/")) {
    return `/devbase${path.slice("/stack".length)}`;
  }
  return `/devbase${path}`;
}

/** Resolve the metadata for a path, or null when the route is app-only. */
export function routeMetaFor(pathname: string, hostname?: string): ResolvedRouteMeta | null {
  const path = metaPathFor(pathname, hostname);

  // The builder and every saved workspace keep the product title and stay out
  // of the index. Canonical stays relative until the Rocko domain is configured.
  if (path === "/build" || path.startsWith("/build/")) {
    return {
      title: "Rocko",
      description: "Rocko is an app builder for building and shipping software in the browser.",
      path,
      canonical: path,
      indexable: false,
    };
  }

  const exact = PUBLIC_ROUTES[path];
  if (exact) {
    return {
      ...exact,
      path,
      canonical: `${SITE_URL}${path === "/" ? "/" : path}`,
      indexable: exact.indexable !== false,
    };
  }

  const docsSection = /^\/docs\/([^/]+)$/.exec(path);
  if (docsSection) {
    const section = docsSection[1];
    const label = DOCS_SECTION_TITLES[section];
    return {
      title: label ? `${label} | Rocko Documentation` : PUBLIC_ROUTES["/docs"].title,
      description: PUBLIC_ROUTES["/docs"].description,
      path,
      canonical: `${SITE_URL}${label ? path : "/docs"}`,
      indexable: true,
    };
  }

  if (isNoIndexPath(path)) {
    return {
      title: "Rocko",
      description: PUBLIC_ROUTES["/"].description,
      path,
      canonical: `${SITE_URL}${path}`,
      indexable: false,
    };
  }


  if (STACK_REDIRECT_ALIASES.has(path)) {
    return {
      title: "WaitBase | Launches",
      description: PUBLIC_ROUTES["/devbase/home"].description,
      path,
      canonical: `${SITE_URL}/devbase/home`,
      indexable: false,
    };
  }

  const legacyPath = canonicalWaitBasePath(path);
  if (legacyPath) {
    const targetMeta =
      PUBLIC_ROUTES[legacyPath] ??
      DYNAMIC_PUBLIC_PREFIXES.find((entry) => legacyPath.startsWith(entry.prefix))?.meta;
    return {
      title: targetMeta?.title ?? "WaitBase | Launch Details",
      description: targetMeta?.description ?? PUBLIC_ROUTES["/devbase/home"].description,
      path,
      canonical: `${SITE_URL}${legacyPath}`,
      indexable: false,
    };
  }

  for (const entry of DYNAMIC_PUBLIC_PREFIXES) {
    if (path.startsWith(entry.prefix)) {
      return {
        ...entry.meta,
        path,
        canonical: `${SITE_URL}${path}`,
        indexable: true,
      };
    }
  }

  // Workspace-scoped public pages: /:workspace/w/:slug and /:workspace/c/:slug.
  const scoped = /^\/[^/]+\/(w|c)\//.exec(path);
  if (scoped) {
    const entry = DYNAMIC_PUBLIC_PREFIXES.find((candidate) =>
      candidate.prefix.startsWith(`/${scoped[1]}/`),
    );
    if (entry) {
      return {
        ...entry.meta,
        path,
        canonical: `${SITE_URL}${path}`,
        indexable: true,
      };
    }
  }

  return null;
}

export function isNoIndexPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  if (NOINDEX_PREFIXES.some((prefix) => path === prefix.replace(/\/$/, "") || path.startsWith(prefix))) {
    return true;
  }
  // Member sign-in is a utility page inside an otherwise public community.
  if (/^\/c\/[^/]+\/auth$/.test(path) || /^\/[^/]+\/c\/[^/]+\/auth$/.test(path)) return true;
  // The post-confirmation screen is a transient state, never a landing page.
  return /^\/w\/[^/]+\/confirmed$/.test(path) || /^\/[^/]+\/w\/[^/]+\/confirmed$/.test(path);
}

/* ── FAQ copy, shared by the pages and their FAQPage structured data ── */

export const LANDING_FAQS: { q: string; a: string }[] = [
  {
    q: "What is Rocko?",
    a: "Rocko is the launch and feedback layer for developer products. You get a waitlist to collect your first members, then a feedback board, roadmap and changelog where those same members tell you what to build.",
  },
  {
    q: "Do I need to know how to code?",
    a: "No. Publish a waitlist page and turn on your feedback board without writing code. Developers can go further with the REST API, API keys and MCP.",
  },
  {
    q: "How do the two modes work?",
    a: "Collect mode makes your waitlist the public front door and keeps feedback members-only while you build. Live mode makes your feedback board the front door and keeps the waitlist collecting for the next launch. Switch anytime; the members and data stay the same.",
  },
  {
    q: "How does the feedback loop work?",
    a: "Members submit ideas, vote and comment. You move requests through planned and in progress, publish a release when they ship, and everyone who voted gets notified. The roadmap and changelog update from the same object.",
  },
  {
    q: "Can I use my own branding?",
    a: "Yes. Every plan uses your logo, colours and theme. Basic adds boards, API and MCP access. Business removes Rocko branding from your pages and widget and adds a custom domain.",
  },
  {
    q: "Can I export my members?",
    a: "Yes. Your list is yours. Export every member whenever you need to.",
  },
  {
    q: "Is there a free plan?",
    a: "Yes. Free is free forever and includes one waitlist, one community and unlimited members. Paid plans start at $10/month.",
  },
  {
    q: "Can I run more than one waitlist?",
    a: "Yes. Free includes one waitlist, Basic includes five, and Business includes unlimited waitlists. Every waitlist feeds the same member base and community.",
  },
  {
    q: "Can I cancel at any time?",
    a: "Yes. Cancel from your billing page whenever you like, and your plan stays active until the end of the billing period.",
  },
];

export const ABOUT_FAQS: { q: string; a: string }[] = [
  {
    q: "What is Rocko?",
    a: "Rocko is the launch and feedback layer for developer products. It gives you a shareable waitlist, a feedback board, a roadmap and a changelog in one workspace, so the people who join early are the same people who shape what you ship.",
  },
  {
    q: "Who is Rocko for?",
    a: "Rocko is for founders, indie makers and product teams launching a developer product. It is built for people who want to collect early interest, learn what their first users need, and close the loop when they ship.",
  },
  {
    q: "Where is Rocko based?",
    a: "Rocko is built in the United Kingdom.",
  },
  {
    q: "Is Rocko the same as Waitomo in New Zealand?",
    a: "No. Rocko is the launch and feedback layer for developer products. Waitomo is a place in New Zealand known for its glowworm caves. The two are unrelated.",
  },
  {
    q: "How much does Rocko cost?",
    a: "Rocko has a free plan with one waitlist, one community and unlimited members. Basic is $10/month with five waitlists, boards, API and MCP, and Business is $30/month with unlimited waitlists, a custom domain and no Rocko branding.",
  },
];

export const PRICING_FAQS: { q: string; a: string }[] = [
  {
    q: "Can I switch plans at any time?",
    a: "Yes, you can upgrade or downgrade whenever you need to from your billing page. Changes take effect immediately and your payment is adjusted prorata.",
  },
  {
    q: "Is there a free plan?",
    a: "Yes. The Free plan is free forever and includes one waitlist, one community and unlimited members. No payment card required, and paid plans start at $10/month.",
  },
  {
    q: "How many Arc Triage requests do I get?",
    a: "Free includes 100 Arc Triage requests per community per month, Basic includes 500 and Business includes 1,500. Past the monthly cap, posts stay available for manual triage.",
  },
  {
    q: "What counts as a member?",
    a: "Anyone who joins a waitlist or joins your community. One person is one member across both surfaces, whether they signed up directly, arrived through a referral, or joined later.",
  },
  {
    q: "Is there a limit on members?",
    a: "No. Every plan, including Free, includes unlimited members and unlimited feedback. Paid plans differ on waitlists, custom domains, branding and team capacity, never on the number of people who can join.",
  },
  {
    q: "Can I run more than one waitlist?",
    a: "Yes. Free includes one waitlist, Basic includes five, and Business includes unlimited waitlists. Every waitlist feeds the same member base and community.",
  },
  {
    q: "Can I run more than one community?",
    a: "Every workspace includes one community. That keeps one member base and one roadmap for your product. Multiple waitlists can feed it.",
  },
  {
    q: "Can I cancel at any time?",
    a: "Yes. Cancel from your billing page whenever you like. Your plan stays active until the end of the current billing period, then drops back to the Free plan.",
  },
];
