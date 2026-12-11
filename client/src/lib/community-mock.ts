import { defaultCommunityConfig, type CommunityConfig } from "@shared/community";
import type { PublicBoardSummary } from "@/lib/boards-api";

/**
 * Mock data for the community feature previews on the marketing site.
 *
 * The community page draws its feed, changelog and roadmap data from the
 * seeded demo builders in `community-demo.ts`, so the preview only needs a
 * believable config to sit on top of it. Everything here can be edited freely
 * when iterating on the page design, nothing reads it outside the preview.
 */

export const MOCK_COMMUNITY_SLUG = "demo-community";

/**
 * The preview shows the real community page wearing the Rocko identity, so
 * the marketing surfaces always advertise this product rather than a stand-in
 * brand. The green symbol ships in `client/public`.
 */
const MOCK_LOGO_URL = "/RockoSymbol.png?v=15";

export type MockBoard = {
  slug: string;
  name: string;
  description: string;
  color: string;
  threadCount: number;
  memberCount: number;
  isDefault: boolean;
};

/** A believable multi-board workspace for the standalone board example. */
export const MOCK_BOARDS: MockBoard[] = [
  {
    slug: MOCK_COMMUNITY_SLUG,
    name: "Main board",
    description: "Product updates, questions and the people building with Rocko.",
    color: "#e2622b",
    threadCount: 128,
    memberCount: 1420,
    isDefault: true,
  },
  {
    slug: "build-in-public",
    name: "Build in Public",
    description: "Share what you shipped this week and the lessons along the way.",
    color: "#3b6fd4",
    threadCount: 86,
    memberCount: 940,
    isDefault: false,
  },
  {
    slug: "private-beta",
    name: "Private Beta",
    description: "Early builds, bug reports and feedback from the beta cohort.",
    color: "#7c5cd6",
    threadCount: 54,
    memberCount: 312,
    isDefault: false,
  },
  {
    slug: "feature-requests",
    name: "Feature Requests",
    description: "Vote on what we build next and follow it through to shipped.",
    color: "#0ea472",
    threadCount: 73,
    memberCount: 1205,
    isDefault: false,
  },
  {
    slug: "design-corner",
    name: "Design Corner",
    description: "Screens, flows and critique from the rest of the community.",
    color: "#b06a8f",
    threadCount: 41,
    memberCount: 508,
    isDefault: false,
  },
  {
    slug: "introductions",
    name: "Introductions",
    description: "Say hello and tell everyone what you are working on.",
    color: "#c9871b",
    threadCount: 67,
    memberCount: 1310,
    isDefault: false,
  },
];

export function mockBoardForSlug(slug?: string | null): MockBoard {
  return MOCK_BOARDS.find((board) => board.slug === slug) ?? MOCK_BOARDS[0];
}

export function mockBoardSummaries(): PublicBoardSummary[] {
  return MOCK_BOARDS.map((board) => ({
    id: `mock-${board.slug}`,
    name: board.name,
    slug: board.slug,
    description: board.description,
    color: board.color,
    icon: null,
    isDefault: board.isDefault,
    threadCount: board.threadCount,
    memberCount: board.memberCount,
    lastActivityAt: null,
  }));
}

export function mockCommunityConfig(): CommunityConfig {
  const config = defaultCommunityConfig("Rocko Community");
  config.visibility = "public";
  config.membersCanPost = true;
  config.logoUrl = MOCK_LOGO_URL;
  config.tagline =
    "Waitlists, referrals and early access. The people building with us, in one place.";
  config.about =
    "Welcome to the Rocko Community. Members get first look at what we ship, a place to swap notes with other builders, and a say in what comes next. Join the stream below to introduce yourself.";
  config.sections = {
    feed: true,
    changelog: true,
    roadmap: true,
    about: true,
  };
  return config;
}
