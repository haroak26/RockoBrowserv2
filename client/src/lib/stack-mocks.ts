import type { FeaturedLaunch, FeaturedLaunchComment, FeaturedLaunchMaker } from "@shared/featured";

const now = Date.now();
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
const maker = (name: string, username: string): FeaturedLaunchMaker => ({
  name,
  username,
  avatarUrl: null,
});

export const MOCK_LAUNCHES: FeaturedLaunch[] = [
  {
    id: "mock-luma",
    makers: [maker("Elena Park", "elenapark"), maker("Sam Rivera", "samrivera")],
    topics: ["Productivity", "Email"],
    waitlistId: "mock-waitlist-luma",
    waitlistName: "Early access",
    waitlistSlug: "early-access",
    workspaceName: "Luma",
    workspaceSlug: "luma",
    workspaceLogoUrl: "/stack-demo/logo-luma.svg",
    imageUrls: ["/stack-demo/launch-luma.svg", "/stack-demo/launch-luma-alt.svg"],
    title: "A calmer inbox for people who ship",
    description:
      "Luma turns noisy product notifications into one quiet morning brief. Built for founders and small teams who need signal, not another feed.",
    usersNeeded: 0,
    joined: 412,
    votes: 148,
    comments: 6,
    createdAt: hoursAgo(1),
  },
  {
    id: "mock-orbit",
    makers: [maker("Jonas Weber", "jonasweber")],
    topics: ["Launch tools", "SaaS"],
    waitlistId: "mock-waitlist-orbit",
    waitlistName: "Founding members",
    waitlistSlug: "founding-members",
    workspaceName: "Orbit",
    workspaceSlug: "orbit",
    workspaceLogoUrl: "/stack-demo/logo-orbit.svg",
    imageUrls: ["/stack-demo/launch-orbit.svg"],
    title: "Run your launch from one calm dashboard",
    description:
      "Plan the launch, collect early access requests and keep every update in one place. Orbit is the command centre for small product teams.",
    usersNeeded: 500,
    joined: 236,
    votes: 96,
    comments: 4,
    createdAt: hoursAgo(3),
  },
  {
    id: "mock-relay",
    makers: [maker("Priya Nair", "priyanair")],
    topics: ["Remote work", "Productivity"],
    waitlistId: "mock-waitlist-relay",
    waitlistName: "Private beta",
    waitlistSlug: "private-beta",
    workspaceName: "Relay",
    workspaceSlug: "relay",
    workspaceLogoUrl: "/stack-demo/logo-relay.svg",
    imageUrls: ["/stack-demo/launch-relay.svg"],
    title: "Async standups that stay out of the way",
    description:
      "Relay gives distributed teams a lightweight daily update without another meeting. Post once, catch up when it suits you.",
    usersNeeded: 0,
    joined: 310,
    votes: 211,
    comments: 8,
    createdAt: hoursAgo(5),
  },
  {
    id: "mock-fable",
    makers: [maker("Sara Lindqvist", "saralindqvist")],
    topics: ["AI", "Customer support"],
    waitlistId: "mock-waitlist-fable",
    waitlistName: "Beta list",
    waitlistSlug: "beta-list",
    workspaceName: "Fable",
    workspaceSlug: "fable",
    workspaceLogoUrl: "/stack-demo/logo-fable.svg",
    imageUrls: ["/stack-demo/launch-fable.svg"],
    title: "Turn customer calls into a launch-ready changelog",
    description:
      "Fable listens to the call, pulls out the decisions and drafts the update your customers actually want to read.",
    usersNeeded: 0,
    joined: 189,
    votes: 74,
    comments: 2,
    createdAt: hoursAgo(8),
  },
  {
    id: "mock-northstar",
    makers: [maker("Noah Bennett", "noahbennett")],
    topics: ["Founders", "Newsletters"],
    waitlistId: "mock-waitlist-northstar",
    waitlistName: "Founder brief",
    waitlistSlug: "founder-brief",
    workspaceName: "Northstar",
    workspaceSlug: "northstar",
    workspaceLogoUrl: "/stack-demo/logo-northstar.svg",
    imageUrls: ["/stack-demo/launch-northstar.svg"],
    title: "A weekly brief for early-stage founders",
    description:
      "One short email with the numbers, decisions and questions that matter this week. No dashboards to maintain.",
    usersNeeded: 1_000,
    joined: 780,
    votes: 132,
    comments: 9,
    createdAt: daysAgo(12),
  },
  {
    id: "mock-typeface",
    makers: [maker("Amara Okafor", "amaraokafor")],
    topics: ["Marketing", "AI"],
    waitlistId: "mock-waitlist-typeface",
    waitlistName: "Early access",
    waitlistSlug: "early-access",
    workspaceName: "Typeface",
    workspaceSlug: "typeface",
    workspaceLogoUrl: "/stack-demo/logo-typeface.svg",
    imageUrls: ["/stack-demo/launch-typeface.svg"],
    title: "A brand voice that stays consistent",
    description:
      "Typeface keeps your product copy, release notes and support replies in one voice as the team grows.",
    usersNeeded: 0,
    joined: 640,
    votes: 187,
    comments: 7,
    createdAt: daysAgo(18),
  },
  {
    id: "mock-pinboard",
    makers: [maker("Leo Martins", "leomartins")],
    topics: ["Product", "Feedback"],
    waitlistId: "mock-waitlist-pinboard",
    waitlistName: "Beta list",
    waitlistSlug: "beta-list",
    workspaceName: "Pinboard",
    workspaceSlug: "pinboard",
    workspaceLogoUrl: "/stack-demo/logo-pinboard.svg",
    imageUrls: ["/stack-demo/launch-pinboard.svg"],
    title: "Collect, rank and ship the feedback that matters",
    description:
      "A simple board for customer feedback with just enough structure to make the next release obvious.",
    usersNeeded: 0,
    joined: 521,
    votes: 63,
    comments: 3,
    createdAt: daysAgo(45),
  },
  {
    id: "mock-sundial",
    makers: [maker("Iris Chen", "irischen")],
    topics: ["Productivity", "Health"],
    waitlistId: "mock-waitlist-sundial",
    waitlistName: "Private beta",
    waitlistSlug: "private-beta",
    workspaceName: "Sundial",
    workspaceSlug: "sundial",
    workspaceLogoUrl: "/stack-demo/logo-sundial.svg",
    imageUrls: ["/stack-demo/launch-sundial.svg"],
    title: "Plan your week around energy, not hours",
    description:
      "Sundial helps you place deep work where your energy is highest and protect the rest of the week from accidental meetings.",
    usersNeeded: 1_500,
    joined: 940,
    votes: 41,
    comments: 5,
    createdAt: daysAgo(80),
  },
];

const MOCK_COMMENTS: Record<string, FeaturedLaunchComment[]> = {
  "mock-luma": [
    {
      id: "mock-comment-luma-1",
      body: "The morning brief is exactly the shape I have been trying to build in Notion. Joined.",
      authorName: "Maya Chen",
      authorAvatarUrl: null,
      createdAt: hoursAgo(2),
      isMine: false,
    },
    {
      id: "mock-comment-luma-2",
      body: "Would love a Slack digest option too, but the default view already feels calm.",
      authorName: "Tom Ellis",
      authorAvatarUrl: null,
      createdAt: hoursAgo(1),
      isMine: false,
    },
  ],
  "mock-orbit": [
    {
      id: "mock-comment-orbit-1",
      body: "The launch checklist is the part every small team reinvents. Good luck with the beta.",
      authorName: "Priya Shah",
      authorAvatarUrl: null,
      createdAt: hoursAgo(2),
      isMine: false,
    },
  ],
};

export type StackMakerProfile = {
  name: string;
  username: string;
  bio: string;
  location?: string;
  website?: string;
  avatarUrl?: string | null;
};

const MOCK_MAKER_PROFILES: Record<string, StackMakerProfile> = {
  elenapark: {
    name: "Elena Park",
    username: "elenapark",
    bio: "Product designer building quieter tools for busy teams. Currently making Luma.",
    location: "London, UK",
    website: "https://luma.example.com",
  },
  samrivera: {
    name: "Sam Rivera",
    username: "samrivera",
    bio: "Front-end engineer at Luma. Small interfaces, fast pages and fewer notifications.",
    location: "Lisbon, Portugal",
  },
  jonasweber: {
    name: "Jonas Weber",
    username: "jonasweber",
    bio: "Founder at Orbit, helping small product teams run launches without the chaos.",
    location: "Berlin, Germany",
  },
  priyanair: {
    name: "Priya Nair",
    username: "priyanair",
    bio: "Building Relay for distributed teams that would rather ship than sit in another meeting.",
    location: "Bengaluru, India",
  },
  saralindqvist: {
    name: "Sara Lindqvist",
    username: "saralindqvist",
    bio: "Founder at Fable, turning customer conversations into useful product updates.",
    location: "Stockholm, Sweden",
  },
  noahbennett: {
    name: "Noah Bennett",
    username: "noahbennett",
    bio: "Writing Northstar, a weekly brief for early-stage founders.",
    location: "New York, US",
  },
  amaraokafor: {
    name: "Amara Okafor",
    username: "amaraokafor",
    bio: "Building Typeface to keep brand voice consistent as teams grow.",
    location: "Lagos, Nigeria",
  },
  leomartins: {
    name: "Leo Martins",
    username: "leomartins",
    bio: "Product person behind Pinboard. Customer feedback, minus the noise.",
    location: "São Paulo, Brazil",
  },
  irischen: {
    name: "Iris Chen",
    username: "irischen",
    bio: "Designing Sundial to help people plan around energy, not hours.",
    location: "Taipei, Taiwan",
  },
};

export function findMockMakerProfile(
  username: string | undefined | null,
): StackMakerProfile | null {
  const key = (username ?? "").replace(/^@/, "").toLowerCase();
  return MOCK_MAKER_PROFILES[key] ?? null;
}

export function isMockLaunchId(id: string | undefined | null): boolean {
  return Boolean(id?.startsWith("mock-"));
}

export function findMockLaunch(id: string | undefined | null): FeaturedLaunch | null {
  return MOCK_LAUNCHES.find((launch) => launch.id === id) ?? null;
}

export function mockCommentsFor(id: string): FeaturedLaunchComment[] {
  return MOCK_COMMENTS[id] ?? [];
}

export function withMockLaunches(launches: FeaturedLaunch[]): FeaturedLaunch[] {
  const realIds = new Set(launches.map((launch) => launch.id));
  return [
    ...MOCK_LAUNCHES.filter((launch) => !realIds.has(launch.id)),
    ...launches,
  ];
}
