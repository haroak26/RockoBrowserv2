/* ─────────────────────────────────────────────────────────────────────────
   Landing-page demo fixtures.

   The demo renders the real app shell and pages inside an isolated query
   client. Every query key the pages touch is seeded here, and `demoResponseFor`
   lets the demo fetch guard serve the same data if anything re-requests it.
   Nothing in this file talks to the network or the database.
   ───────────────────────────────────────────────────────────────────────── */

import type { QueryClient } from '@tanstack/react-query';
import { PLAN_LIMITS } from '@shared/schema';
import { defaultCommunityConfig } from '@shared/community';
import type { AppUser, PlanInfo } from '@/hooks/use-user';
import type { Project } from '@/contexts/project-context';
import { buildDemoChangelog, buildDemoRoadmap } from '@/lib/community-demo';

export const DEMO_PROJECT_ID = 'demo-acme-labs';

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const daysAhead = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const dayKey = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

/* ── User & project ─────────────────────────────────────────────────── */

export const DEMO_USER = {
  id: 'demo-user-1',
  publicId: 'demo-public-1',
  username: 'alexrivera',
  email: 'alex@acmelabs.dev',
  displayName: 'Alex Rivera',
  avatarUrl: null,
  createdAt: new Date(daysAgo(214)),
  emailVerified: true,
  pendingEmail: null,
  newsletterSubscribed: true,
  productUpdates: true,
  securityAlerts: true,
  billingUpdates: true,
  emailChangeCount: 0,
  theme: 'system',
  totpSecret: null,
  totpEnabled: false,
  onboardingStep: 5,
  lastProjectId: DEMO_PROJECT_ID,
  hasPassword: true,
  authProvider: 'local',
} as unknown as AppUser;

export const DEMO_PLAN: PlanInfo = {
  plan: 'team',
  status: 'active',
  paused: false,
  cancelAtPeriodEnd: false,
  billingPeriod: 'monthly',
  renewsAt: daysAhead(12),
  limits: PLAN_LIMITS.team,
  usage: {
    waitlists: 3,
    subscribers: 1248,
    formFields: 6,
    domains: 1,
    autoTriageRequests: 12,
  },
};

export const DEMO_PROJECTS: Project[] = [
  {
    id: DEMO_PROJECT_ID,
    name: 'Rocko Demo',
    slug: 'acme-labs',
    supportCode: 'ACME-4821',
    logoUrl: '/RockoSymbol.png',
    publicKey: 'pk_demo_7f3c9a21b4',
    role: 'owner',
    stage: 'collect',
    confidenceThreshold: 0.7,
    createdAt: daysAgo(214),
  },
];

/* ── Waitlists & stats ────────────────────────────────────────────────── */

export const DEMO_WAITLISTS = [
  {
    id: 'demo-waitlist-1',
    name: 'Private Beta',
    slug: 'private-beta',
    template: 'round',
    status: 'published',
    publishedAt: daysAgo(31),
    createdAt: daysAgo(64),
    updatedAt: daysAgo(2),
    subscriberCount: 612,
    pendingCount: 24,
  },
  {
    id: 'demo-waitlist-2',
    name: 'Founding Design Partners',
    slug: 'founding-design-partners',
    template: 'round',
    status: 'published',
    publishedAt: daysAgo(58),
    createdAt: daysAgo(90),
    updatedAt: daysAgo(6),
    subscriberCount: 348,
    pendingCount: 11,
  },
  {
    id: 'demo-waitlist-3',
    name: 'iOS Launch List',
    slug: 'ios-launch-list',
    template: 'round',
    status: 'published',
    publishedAt: daysAgo(12),
    createdAt: daysAgo(21),
    updatedAt: daysAgo(1),
    subscriberCount: 214,
    pendingCount: 7,
  },
  {
    id: 'demo-waitlist-4',
    name: 'Affiliate Program',
    slug: 'affiliate-program',
    template: 'round',
    status: 'draft',
    publishedAt: null,
    createdAt: daysAgo(9),
    updatedAt: daysAgo(4),
    subscriberCount: 110,
    pendingCount: 0,
  },
];

/** 30-day shape for the home sparklines and the analytics chart. */
const DEMO_SERIES = Array.from({ length: 30 }, (_, i) => {
  const wave = Math.abs(Math.sin(i / 3.2));
  const signups = 6 + Math.round(wave * 9) + (i % 7 === 0 ? 5 : 0);
  const confirmed = Math.max(2, signups - (2 + (i % 4)));
  return {
    day: dayKey(29 - i),
    subscribers: signups,
    referred: Math.max(1, Math.round(signups * 0.34)),
    waitlists: i % 9 === 0 ? 1 : 0,
    signups,
    confirmed,
  };
});

export const DEMO_WAITLIST_STATS = {
  waitlists: { total: 4, published: 3 },
  subscribers: {
    total: 1326,
    confirmed: 1284,
    pending: 42,
    unsubscribed: 9,
    last7Days: 96,
    referred: 326,
    inReview: 12,
    members: 1128,
    declined: 34,
  },
  series: DEMO_SERIES,
  recent: [
    { id: 'demo-sub-1', email: 'maya.rahman@hey.com', name: 'Maya Rahman', status: 'confirmed', position: 1, createdAt: daysAgo(0), waitlistName: 'Private Beta', waitlistSlug: 'private-beta', waitlistId: 'demo-waitlist-1' },
    { id: 'demo-sub-5', email: 'amara.okafor@hey.com', name: 'Amara Okafor', status: 'pending', position: 9, createdAt: daysAgo(1), waitlistName: 'Private Beta', waitlistSlug: 'private-beta', waitlistId: 'demo-waitlist-1' },
    { id: 'demo-sub-3', email: 'priya.sharma@buildfast.io', name: 'Priya Sharma', status: 'confirmed', position: 6, createdAt: daysAgo(2), waitlistName: 'Private Beta', waitlistSlug: 'private-beta', waitlistId: 'demo-waitlist-1' },
    { id: 'demo-sub-7', email: 'ines.silva@outlook.com', name: 'Ines Silva', status: 'pending', position: 14, createdAt: daysAgo(3), waitlistName: 'iOS Launch List', waitlistSlug: 'ios-launch-list', waitlistId: 'demo-waitlist-3' },
    { id: 'demo-sub-4', email: 'theo.bennett@gmail.com', name: 'Theo Bennett', status: 'confirmed', position: 4, createdAt: daysAgo(4), waitlistName: 'iOS Launch List', waitlistSlug: 'ios-launch-list', waitlistId: 'demo-waitlist-3' },
  ],
};

/* ── Subscribers ──────────────────────────────────────────────────────── */

const DEMO_SUBSCRIBER_ROWS = [
  {
    id: 'demo-sub-1',
    waitlistId: 'demo-waitlist-1',
    waitlistName: 'Private Beta',
    waitlistSlug: 'private-beta',
    email: 'maya.rahman@hey.com',
    name: 'Maya Rahman',
    fields: { company: 'Northwind Labs', role: 'Founder' },
    position: 1,
    referralCode: 'MAYA24',
    referredBy: null,
    status: 'confirmed',
    confirmedAt: daysAgo(29),
    createdAt: daysAgo(30),
    referrals: 24,
    effectivePosition: 1,
  },
  {
    id: 'demo-sub-2',
    waitlistId: 'demo-waitlist-2',
    waitlistName: 'Founding Design Partners',
    waitlistSlug: 'founding-design-partners',
    email: 'jonas.kowalski@studio.co',
    name: 'Jonas Kowalski',
    fields: { company: 'Studio Kowalski', role: 'Design lead' },
    position: 2,
    referralCode: 'JONAS17',
    referredBy: null,
    status: 'confirmed',
    confirmedAt: daysAgo(27),
    createdAt: daysAgo(28),
    referrals: 17,
    effectivePosition: 2,
  },
  {
    id: 'demo-sub-3',
    waitlistId: 'demo-waitlist-1',
    waitlistName: 'Private Beta',
    waitlistSlug: 'private-beta',
    email: 'priya.sharma@buildfast.io',
    name: 'Priya Sharma',
    fields: { company: 'BuildFast', role: 'Product' },
    position: 6,
    referralCode: 'PRIYA11',
    referredBy: 'MAYA24',
    status: 'confirmed',
    confirmedAt: daysAgo(24),
    createdAt: daysAgo(25),
    referrals: 11,
    effectivePosition: 3,
  },
  {
    id: 'demo-sub-4',
    waitlistId: 'demo-waitlist-3',
    waitlistName: 'iOS Launch List',
    waitlistSlug: 'ios-launch-list',
    email: 'theo.bennett@gmail.com',
    name: 'Theo Bennett',
    fields: { platform: 'iOS', role: 'Engineer' },
    position: 4,
    referralCode: 'THEO08',
    referredBy: null,
    status: 'confirmed',
    confirmedAt: daysAgo(11),
    createdAt: daysAgo(12),
    referrals: 8,
    effectivePosition: 4,
  },
  {
    id: 'demo-sub-5',
    waitlistId: 'demo-waitlist-1',
    waitlistName: 'Private Beta',
    waitlistSlug: 'private-beta',
    email: 'amara.okafor@hey.com',
    name: 'Amara Okafor',
    fields: null,
    position: 9,
    referralCode: 'AMARA05',
    referredBy: null,
    status: 'pending',
    confirmedAt: null,
    createdAt: daysAgo(3),
    referrals: 0,
    effectivePosition: 9,
  },
  {
    id: 'demo-sub-6',
    waitlistId: 'demo-waitlist-2',
    waitlistName: 'Founding Design Partners',
    waitlistSlug: 'founding-design-partners',
    email: 'luca.moretti@draft.it',
    name: 'Luca Moretti',
    fields: { company: 'Draft', role: 'CTO' },
    position: 11,
    referralCode: 'LUCA03',
    referredBy: 'JONAS17',
    status: 'pending',
    confirmedAt: null,
    createdAt: daysAgo(2),
    referrals: 0,
    effectivePosition: 11,
  },
  {
    id: 'demo-sub-7',
    waitlistId: 'demo-waitlist-3',
    waitlistName: 'iOS Launch List',
    waitlistSlug: 'ios-launch-list',
    email: 'ines.silva@outlook.com',
    name: 'Ines Silva',
    fields: { platform: 'iOS' },
    position: 14,
    referralCode: 'INES02',
    referredBy: null,
    status: 'pending',
    confirmedAt: null,
    createdAt: daysAgo(1),
    referrals: 0,
    effectivePosition: 14,
  },
  {
    id: 'demo-sub-8',
    waitlistId: 'demo-waitlist-4',
    waitlistName: 'Affiliate Program',
    waitlistSlug: 'affiliate-program',
    email: 'noah.andersson@affiliate.se',
    name: 'Noah Andersson',
    fields: { channel: 'Newsletter' },
    position: 18,
    referralCode: 'NOAH06',
    referredBy: null,
    status: 'confirmed',
    confirmedAt: daysAgo(6),
    createdAt: daysAgo(7),
    referrals: 6,
    effectivePosition: 15,
  },
  {
    id: 'demo-sub-9',
    waitlistId: 'demo-waitlist-1',
    waitlistName: 'Private Beta',
    waitlistSlug: 'private-beta',
    email: 'freya.lindqvist@north.se',
    name: 'Freya Lindqvist',
    fields: null,
    position: 21,
    referralCode: 'FREYA01',
    referredBy: null,
    status: 'unsubscribed',
    confirmedAt: daysAgo(18),
    createdAt: daysAgo(19),
    referrals: 1,
    effectivePosition: 20,
  },
  {
    id: 'demo-sub-10',
    waitlistId: 'demo-waitlist-2',
    waitlistName: 'Founding Design Partners',
    waitlistSlug: 'founding-design-partners',
    email: 'ravi.nair@northwind.dev',
    name: 'Ravi Nair',
    fields: { company: 'Northwind Labs', role: 'Design' },
    position: 23,
    referralCode: 'RAVI04',
    referredBy: 'MAYA24',
    status: 'confirmed',
    confirmedAt: daysAgo(15),
    createdAt: daysAgo(16),
    referrals: 4,
    effectivePosition: 12,
  },
];

export const DEMO_SUBSCRIBERS = {
  rows: DEMO_SUBSCRIBER_ROWS,
  total: 1326,
  page: 1,
  limit: 25,
  hasMore: true,
  counts: { confirmed: 1275, pending: 42, unsubscribed: 9 },
  communityCounts: { pending: 12, approved: 1128, rejected: 34 },
};

/* ── Audience intelligence ────────────────────────────────────────────── */

export const DEMO_AUDIENCE = {
  settings: {
    checkDeliverability: true,
    blockDisposable: true,
    flagRisky: true,
    enrichProfiles: true,
    overwriteEnrichment: false,
  },
  rows: [
    {
      id: 'demo-audience-1',
      email: 'maya.chen@northstar.studio',
      name: 'Maya Chen',
      status: 'confirmed',
      communityStatus: 'approved',
      health: 'deliverable',
      healthReason: 'accepted_email',
      healthScore: 96,
      healthCheckedAt: daysAgo(0),
      enrichment: {
        displayName: 'Maya Chen',
        company: 'Northstar Studio',
        provider: 'Google Workspace',
        location: 'London, UK',
        website: 'https://northstar.studio',
        githubUrl: 'https://github.com/mayachen',
        free: false,
        roleAccount: false,
        checkedAt: daysAgo(0),
      },
      enrichedAt: daysAgo(0),
      createdAt: daysAgo(2),
    },
    {
      id: 'demo-audience-2',
      email: 'leo@fieldnotes.app',
      name: 'Leo Martins',
      status: 'confirmed',
      communityStatus: 'approved',
      health: 'deliverable',
      healthReason: 'accepted_email',
      healthScore: 91,
      healthCheckedAt: daysAgo(1),
      enrichment: {
        displayName: 'Leo Martins',
        company: 'Fieldnotes',
        provider: 'Fastmail',
        location: 'Lisbon, PT',
        website: 'https://fieldnotes.app',
        free: false,
        roleAccount: false,
        checkedAt: daysAgo(1),
      },
      enrichedAt: daysAgo(1),
      createdAt: daysAgo(4),
    },
    {
      id: 'demo-audience-3',
      email: 'sam@mailinator.com',
      name: 'Sam Okafor',
      status: 'confirmed',
      communityStatus: 'pending',
      health: 'disposable',
      healthReason: 'disposable_mailbox',
      healthScore: 25,
      healthCheckedAt: daysAgo(1),
      enrichment: {
        provider: 'Mailinator',
        free: true,
        roleAccount: false,
        checkedAt: daysAgo(1),
      },
      enrichedAt: daysAgo(1),
      createdAt: daysAgo(5),
    },
    {
      id: 'demo-audience-4',
      email: 'jordan@risky-mail.dev',
      name: 'Jordan Blake',
      status: 'confirmed',
      communityStatus: 'approved',
      health: 'risky',
      healthReason: 'catch_all',
      healthScore: 62,
      healthCheckedAt: daysAgo(2),
      enrichment: {
        provider: 'Google Workspace',
        free: false,
        roleAccount: false,
        checkedAt: daysAgo(2),
      },
      enrichedAt: daysAgo(2),
      createdAt: daysAgo(7),
    },
    {
      id: 'demo-audience-5',
      email: 'noa@bounced-mail.xyz',
      name: 'Noa Levi',
      status: 'confirmed',
      communityStatus: 'pending',
      health: 'undeliverable',
      healthReason: 'rejected_email',
      healthScore: 0,
      healthCheckedAt: daysAgo(3),
      enrichment: null,
      enrichedAt: null,
      createdAt: daysAgo(9),
    },
    {
      id: 'demo-audience-6',
      email: 'priya.sharma@buildfast.io',
      name: 'Priya Sharma',
      status: 'pending',
      communityStatus: 'none',
      health: 'unknown',
      healthReason: null,
      healthScore: null,
      healthCheckedAt: null,
      enrichment: null,
      enrichedAt: null,
      createdAt: daysAgo(0),
    },
  ],
  total: 6,
  counts: {
    all: 6,
    deliverable: 2,
    risky: 1,
    disposable: 1,
    undeliverable: 1,
    unknown: 1,
  },
  page: 1,
  limit: 25,
  hasMore: false,
};

/** Per-subscriber detail payload, keyed by subscriber id. */
export const DEMO_SUBSCRIBER_DETAILS: Record<string, unknown> = Object.fromEntries(
  DEMO_SUBSCRIBER_ROWS.map((row) => [
    row.id,
    {
      ...row,
      referrals: row.referrals ?? 0,
      effectivePosition: row.effectivePosition ?? row.position,
      referrerEmail: row.referredBy ? 'maya.rahman@hey.com' : null,
      referred: (row.referrals ?? 0) > 0
        ? [
            { email: 'priya.sharma@buildfast.io', status: 'confirmed', createdAt: daysAgo(24) },
            { email: 'ravi.nair@northwind.dev', status: 'confirmed', createdAt: daysAgo(15) },
          ].slice(0, Math.min(row.referrals ?? 0, 2))
        : [],
    },
  ]),
);

/** Waitlist shape returned when the subscriber detail view loads its config. */
export const DEMO_WAITLIST_CONFIG: Record<string, unknown> = Object.fromEntries(
  DEMO_WAITLISTS.map((waitlist) => [
    waitlist.id,
    {
      id: waitlist.id,
      name: waitlist.name,
      slug: waitlist.slug,
      status: waitlist.status,
      config: {
        form: {
          fields: [
            { key: 'company', label: 'Company' },
            { key: 'role', label: 'Role' },
            { key: 'platform', label: 'Platform' },
            { key: 'channel', label: 'Channel' },
          ],
        },
      },
    },
  ]),
);

/* ── Analytics ────────────────────────────────────────────────────────── */

export const DEMO_ANALYTICS = {
  range: { key: '30d' as const, days: 30 },
  waitlists: { total: 4, published: 3 },
  subscribers: {
    total: 1326,
    confirmed: 1284,
    pending: 42,
    unsubscribed: 9,
    referred: 326,
    newInRange: 96,
    newConfirmedInRange: 78,
    newReferredInRange: 41,
    newPrevious: 88,
  },
  series: DEMO_SERIES.map((point) => ({
    day: point.day,
    signups: point.signups,
    confirmed: point.confirmed,
  })),
  breakdown: [
    { id: 'demo-waitlist-1', name: 'Private Beta', slug: 'private-beta', status: 'published', confirmed: 588, pending: 24, unsubscribed: 4, newInRange: 44, referred: 168 },
    { id: 'demo-waitlist-2', name: 'Founding Design Partners', slug: 'founding-design-partners', status: 'published', confirmed: 337, pending: 11, unsubscribed: 3, newInRange: 22, referred: 91 },
    { id: 'demo-waitlist-3', name: 'iOS Launch List', slug: 'ios-launch-list', status: 'published', confirmed: 207, pending: 7, unsubscribed: 2, newInRange: 30, referred: 47 },
    { id: 'demo-waitlist-4', name: 'Affiliate Program', slug: 'affiliate-program', status: 'draft', confirmed: 110, pending: 0, unsubscribed: 0, newInRange: 0, referred: 20 },
  ],
};

/* ── Announcements ────────────────────────────────────────────────────── */

export const DEMO_ANNOUNCEMENTS = [
  {
    id: 'demo-ann-1',
    title: 'Referral rewards are live',
    linkLabel: 'See the changelog',
    linkUrl: 'https://acmelabs.dev/changelog',
    titleColor: null,
    linkColor: null,
    status: 'published',
    surfaces: ['community', 'waitlist'],
    emailMembers: true,
    emailSentAt: daysAgo(6),
    publishedAt: daysAgo(6),
    createdAt: daysAgo(6),
    updatedAt: daysAgo(6),
  },
  {
    id: 'demo-ann-2',
    title: 'Beta invites go out next week',
    linkLabel: null,
    linkUrl: null,
    titleColor: '#1f1f1f',
    linkColor: null,
    status: 'published',
    surfaces: ['community'],
    emailMembers: false,
    emailSentAt: null,
    publishedAt: daysAgo(2),
    createdAt: daysAgo(2),
    updatedAt: daysAgo(2),
  },
  {
    id: 'demo-ann-3',
    title: 'Founding member pricing ends soon',
    linkLabel: 'Lock in pricing',
    linkUrl: 'https://acmelabs.dev/pricing',
    titleColor: null,
    linkColor: '#f97316',
    status: 'draft',
    surfaces: ['waitlist'],
    emailMembers: true,
    emailSentAt: null,
    publishedAt: null,
    createdAt: daysAgo(1),
    updatedAt: daysAgo(1),
  },
];

/* ── Community ────────────────────────────────────────────────────────── */

const demoCommunityConfig = defaultCommunityConfig('Acme Labs Community');
demoCommunityConfig.visibility = 'public';
demoCommunityConfig.membersCanPost = true;
demoCommunityConfig.sections = {
  feed: true,
  changelog: true,
  roadmap: true,
  about: true,
};

export const DEMO_COMMUNITY = {
  id: 'demo-community-1',
  name: 'Acme Labs Community',
  slug: 'acme-labs',
  status: 'published' as const,
  config: demoCommunityConfig,
  slugChanges: [],
  publishedAt: daysAgo(40),
  launchedAt: daysAgo(40),
  updatedAt: daysAgo(2),
};

export const DEMO_COMMUNITY_OVERVIEW = {
  community: DEMO_COMMUNITY,
  waitlists: [
    { id: 'demo-waitlist-1', name: 'Private Beta', slug: 'private-beta', linked: true },
    { id: 'demo-waitlist-2', name: 'Founding Design Partners', slug: 'founding-design-partners', linked: true },
    { id: 'demo-waitlist-3', name: 'iOS Launch List', slug: 'ios-launch-list', linked: false },
  ],
  stats: { memberCount: 1128, pendingCount: 12 },
};

export const DEMO_COMMUNITY_INSIGHTS = {
  changelog: buildDemoChangelog(),
  roadmap: buildDemoRoadmap(),
  tagColors: { New: '#0ea472', Improved: '#3b6fd4', Fixed: '#c9871b' },
};

export const DEMO_FEEDBACK = [
  { id: 'demo-fb-1', kind: 'feature_request' as const, title: 'Weekly digest of what shipped', body: 'The feed is great but I keep missing the good bits. A Friday summary would be perfect.', authorName: 'Maya Rahman', votes: 42, comments: 5, createdAt: daysAgo(4), updatedAt: daysAgo(4), status: 'planned' as const, origin: 'manual' as const, sourcePostId: null, sourcePostTitle: null },
  { id: 'demo-fb-2', kind: 'bug' as const, title: 'Invite link opens the homepage on iOS', body: 'On mobile the invite lands on the homepage instead of the community page. Desktop works fine.', authorName: 'Jonas Kowalski', votes: 28, comments: 7, createdAt: daysAgo(3), updatedAt: daysAgo(3), status: 'in_progress' as const, origin: 'manual' as const, sourcePostId: null, sourcePostTitle: null },
  { id: 'demo-fb-3', kind: 'feature_request' as const, title: 'Pin a starter thread for new members', body: 'New folks need somewhere obvious to say hello. A pinned intro thread would do it.', authorName: 'Priya Sharma', votes: 19, comments: 3, createdAt: daysAgo(2), updatedAt: daysAgo(2), status: 'pending' as const, origin: 'manual' as const, sourcePostId: null, sourcePostTitle: null },
  { id: 'demo-fb-4', kind: 'feedback' as const, title: 'Referral links are working', body: 'Two friends joined this morning. The founding member badge is a nice touch.', authorName: 'Theo Bennett', votes: 11, comments: 2, createdAt: daysAgo(1), updatedAt: daysAgo(1), status: 'shipped' as const, origin: 'manual' as const, sourcePostId: null, sourcePostTitle: null },
];

/* ── Unified members (the updated Members page) ───────────────────────── */

const DEMO_MEMBER_FEEDBACK_COUNTS: Record<string, number> = {
  'Maya Rahman': 1,
  'Jonas Kowalski': 1,
  'Priya Sharma': 1,
  'Theo Bennett': 1,
};

export const DEMO_WORKSPACE_MEMBERS = {
  members: DEMO_SUBSCRIBER_ROWS.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: null,
    source: 'waitlist',
    createdAt: row.createdAt,
    lastSeenAt: row.confirmedAt ?? row.createdAt,
    waitlistEntries: 1,
    feedbackCount: DEMO_MEMBER_FEEDBACK_COUNTS[row.name] ?? 0,
    waitlistStatus: row.status,
  })),
  nextCursor: null,
};

export function demoWorkspaceMemberDetail(id: string) {
  const row =
    DEMO_SUBSCRIBER_ROWS.find((member) => member.id === id) ?? DEMO_SUBSCRIBER_ROWS[0];
  const feedback = DEMO_FEEDBACK.filter((item) => item.authorName === row.name);

  return {
    member: {
      id: row.id,
      email: row.email,
      name: row.name,
      avatarUrl: null,
      source: 'waitlist',
      emailHealth: 'deliverable',
      notifyStatusChanges: true,
      notifyReleases: true,
      emailOptedOutAt: null,
      firstSeenAt: row.createdAt,
      lastSeenAt: row.confirmedAt ?? row.createdAt,
    },
    waitlistEntries: [
      {
        id: `entry-${row.id}`,
        status: row.status,
        position: row.position,
        waitlistName: row.waitlistName,
      },
    ],
    feedback: feedback.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      body: item.body,
      status: item.status,
      visibility: 'public' as const,
      pinned: false,
      anonymous: false,
      votesCount: item.votes,
      commentsCount: item.comments,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      scheduledAt: null,
      hidden: false,
      author: { name: item.authorName, avatarUrl: null, initials: '' },
      topic: null,
      viewerVoted: false,
      viewerFollowing: false,
      releaseId: null,
    })),
    emails: [
      { id: `email-confirm-${row.id}`, type: 'confirmation', status: 'delivered' },
      { id: `email-receipt-${row.id}`, type: 'receipt', status: 'delivered' },
    ],
  };
}

export const DEMO_DOMAINS = {
  configured: true,
  plan: 'team',
  limits: { waitlist: 'unlimited' as const, community: 1 as const },
  domains: [
    {
      id: 'demo-domain-1',
      hostname: 'community.acmelabs.dev',
      status: 'active' as const,
      cnameTarget: 'domains.askrocko.com',
      verificationName: '_askrocko.community',
      verificationValue: 'waitimo-verify=7f3c9a21',
      errorMessage: null,
      lastCheckedAt: daysAgo(1),
      createdAt: daysAgo(18),
      targetType: 'community' as const,
      targetId: 'demo-community-1',
      targetName: 'Acme Labs Community',
      targetSlug: 'acme-labs',
    },
  ],
};

export const DEMO_FEATURED_SETTINGS = {
  enabled: true,
  limit: 'unlimited' as const,
  waitlists: [
    {
      id: 'demo-waitlist-1',
      name: 'Private Beta',
      slug: 'private-beta',
      status: 'published',
      subscriberCount: 612,
      maxSignups: null,
      launch: {
        id: 'demo-launch-1',
        title: 'Private Beta',
        description: 'The first public build of Rocko Demo.',
        usersNeeded: 1000,
        imageUrls: [],
        createdAt: daysAgo(10),
      },
    },
    {
      id: 'demo-waitlist-2',
      name: 'Founding Design Partners',
      slug: 'founding-design-partners',
      status: 'published',
      subscriberCount: 348,
      maxSignups: null,
      launch: null,
    },
  ],
};

/* ── Broadcasts ───────────────────────────────────────────────────────── */

export const DEMO_BROADCASTS = [
  {
    id: 'demo-broadcast-1',
    subject: 'The private beta is open',
    preheader: 'Your invite is ready when you are.',
    headline: 'Come break the beta',
    bodyHtml:
      '<p>Hey {{first_name}},</p><p>The private beta is open. Your invite is waiting inside {{workspace_name}}.</p>',
    ctaLabel: 'Open the beta',
    ctaUrl: 'https://acmelabs.dev',
    audience: { kind: 'all' as const },
    status: 'sent' as const,
    createdAt: daysAgo(12),
    updatedAt: daysAgo(11),
    scheduledFor: null,
    sentAt: daysAgo(11),
    stats: { recipients: 1248, opens: 731, clicks: 184 },
  },
  {
    id: 'demo-broadcast-2',
    subject: 'Design partner update',
    preheader: 'What we shipped this week.',
    headline: 'A faster board',
    bodyHtml:
      '<p>Hey {{first_name}},</p><p>We shipped a faster feedback board and fixed the iOS invite link.</p>',
    ctaLabel: 'See what changed',
    ctaUrl: 'https://acmelabs.dev/changelog',
    audience: { kind: 'all' as const },
    status: 'scheduled' as const,
    createdAt: daysAgo(2),
    updatedAt: daysAgo(1),
    scheduledFor: daysAhead(3),
    sentAt: null,
    stats: null,
  },
  {
    id: 'demo-broadcast-3',
    subject: 'A quieter launch',
    preheader: '',
    headline: 'Notes from the build',
    bodyHtml:
      '<p>Hey {{first_name}},</p><p>Here is what we have been working on at {{workspace_name}}.</p>',
    ctaLabel: 'Take a look',
    ctaUrl: '',
    audience: { kind: 'all' as const },
    status: 'draft' as const,
    createdAt: daysAgo(1),
    updatedAt: daysAgo(0),
    scheduledFor: null,
    sentAt: null,
    stats: null,
  },
];

/* ── Team ─────────────────────────────────────────────────────────────── */

export interface DemoMember {
  id: string;
  email: string;
  role: string;
  status: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  available: boolean;
}

export const DEMO_MEMBERS: DemoMember[] = [
  { id: 'member-1', email: 'alex@acmelabs.dev', role: 'owner', status: 'active', displayName: 'Alex Rivera', avatarUrl: null, available: true },
  { id: 'member-2', email: 'priya@acmelabs.dev', role: 'admin', status: 'active', displayName: 'Priya Nair', avatarUrl: null, available: true },
  { id: 'member-3', email: 'marcus@acmelabs.dev', role: 'editor', status: 'active', displayName: 'Marcus Webb', avatarUrl: null, available: true },
  { id: 'member-4', email: 'kim@acmelabs.dev', role: 'editor', status: 'active', displayName: 'Kim Nakamura', avatarUrl: null, available: false },
  { id: 'member-5', email: 'jon@acmelabs.dev', role: 'viewer', status: 'invited', displayName: 'Jon Okafor', avatarUrl: null, available: true },
];

export const DEMO_REWARDS = {
  rewards: {
    status: 'published' as const,
    rewards: [
      { id: 'reward-1', type: 'position-boost' as const, title: '25 places up the list', description: 'Jump ahead of the queue at launch.', code: '', url: '', boost: 25, referrals: 3 },
      { id: 'reward-2', type: 'coupon' as const, title: '20% off for 3 months', description: 'A discount code for the first year.', code: 'EARLY20', url: '', boost: 0, referrals: 5 },
      { id: 'reward-3', type: 'position-boost' as const, title: 'Top of the waitlist', description: 'Jump 100 places up the list.', code: '', url: '', boost: 100, referrals: 10 },
    ],
  },
  live: true,
  stats: {
    confirmedSubscribers: 1248,
    referrals: 312,
    rewards: [
      { id: 'reward-1', referrals: 3, unlocked: 41 },
      { id: 'reward-2', referrals: 5, unlocked: 27 },
      { id: 'reward-3', referrals: 10, unlocked: 9 },
    ],
  },
};

/* ── Query cache seeding ──────────────────────────────────────────────── */

export function seedDemoQueryClient(client: QueryClient): void {
  client.setQueryData(['/api/me'], DEMO_USER);
  client.setQueryData([`/api/projects/${DEMO_PROJECT_ID}/plan`], DEMO_PLAN);
  client.setQueryData(['/api/projects'], DEMO_PROJECTS);
  client.setQueryData([`/api/projects/${DEMO_PROJECT_ID}/members`], DEMO_MEMBERS);

  // Waitlists (both key shapes the pages use).
  client.setQueryData([`/api/waitlists?projectId=${DEMO_PROJECT_ID}`], DEMO_WAITLISTS);
  client.setQueryData(['/api/waitlists', DEMO_PROJECT_ID], DEMO_WAITLISTS);

  client.setQueryData(['/api/projects/waitlist-stats', DEMO_PROJECT_ID], DEMO_WAITLIST_STATS);
  client.setQueryData(
    ['/api/subscribers', DEMO_PROJECT_ID, null, 'all', '', 'newest', 1],
    DEMO_SUBSCRIBERS,
  );
  client.setQueryData(['/api/audience', DEMO_PROJECT_ID, 'all', 1], DEMO_AUDIENCE);
  client.setQueryData(['/api/projects/analytics', DEMO_PROJECT_ID, '30d', null], DEMO_ANALYTICS);
  client.setQueryData(['/api/projects/rewards', DEMO_PROJECT_ID], DEMO_REWARDS);

  client.setQueryData(['announcements', DEMO_PROJECT_ID], DEMO_ANNOUNCEMENTS);

  client.setQueryData(['community-feedback', DEMO_PROJECT_ID], DEMO_FEEDBACK);
  client.setQueryData(['my-community', DEMO_PROJECT_ID], DEMO_COMMUNITY);
  client.setQueryData(['community-insights', DEMO_PROJECT_ID], DEMO_COMMUNITY_INSIGHTS);
  client.setQueryData(['community', 'mine', DEMO_PROJECT_ID], DEMO_COMMUNITY_OVERVIEW);
  client.setQueryData(['/api/communities/mine', DEMO_PROJECT_ID], DEMO_COMMUNITY);
  client.setQueryData(['custom-domains', DEMO_PROJECT_ID], DEMO_DOMAINS);

  client.setQueryData(['/api/featured/mine', DEMO_PROJECT_ID], DEMO_FEATURED_SETTINGS);
  client.setQueryData(['broadcasts', DEMO_PROJECT_ID], DEMO_BROADCASTS);
  client.setQueryData(['broadcast-audience-count', DEMO_PROJECT_ID], 1284);
  for (const broadcast of DEMO_BROADCASTS) {
    client.setQueryData(['broadcast', broadcast.id], broadcast);
  }

  // Members page: the unified list and every member drawer.
  client.setQueryData(['workspace-members', DEMO_PROJECT_ID, ''], DEMO_WORKSPACE_MEMBERS);
  for (const member of DEMO_WORKSPACE_MEMBERS.members) {
    client.setQueryData(
      ['workspace-member', DEMO_PROJECT_ID, member.id],
      demoWorkspaceMemberDetail(member.id),
    );
  }

  // Subscriber detail + waitlist config, so opening a row never waits.
  for (const [id, detail] of Object.entries(DEMO_SUBSCRIBER_DETAILS)) {
    const row = DEMO_SUBSCRIBER_ROWS.find((item) => item.id === id);
    if (row) {
      client.setQueryData(['/api/waitlists', row.waitlistId, 'subscribers', id], detail);
    }
  }
  for (const [waitlistId, config] of Object.entries(DEMO_WAITLIST_CONFIG)) {
    client.setQueryData(['/api/waitlists', waitlistId, 'config'], config);
  }
}

/* ── Fetch-guard responses ────────────────────────────────────────────── */

/** Mock payload for a demo GET, or undefined when the path is not part of the demo. */
export function demoResponseFor(pathname: string): unknown | undefined {
  if (/^\/api\/projects\/[^/]+\/plan$/.test(pathname)) return DEMO_PLAN;
  if (pathname === '/api/projects') return DEMO_PROJECTS;
  if (pathname === `/api/projects/${DEMO_PROJECT_ID}/members`) return DEMO_MEMBERS;
  if (pathname === '/api/waitlists') return DEMO_WAITLISTS;
  if (pathname === '/api/projects/waitlist-stats') return DEMO_WAITLIST_STATS;
  if (pathname === '/api/subscribers') return DEMO_SUBSCRIBERS;
  if (pathname === '/api/audience') return DEMO_AUDIENCE;
  if (pathname === '/api/projects/analytics') return DEMO_ANALYTICS;
  if (pathname === `/api/projects/${DEMO_PROJECT_ID}/rewards`) return DEMO_REWARDS;

  if (pathname === `/api/projects/${DEMO_PROJECT_ID}/announcements`) {
    return { announcements: DEMO_ANNOUNCEMENTS };
  }

  if (pathname === '/api/communities/mine/insights') return DEMO_COMMUNITY_INSIGHTS;
  if (pathname === '/api/communities/mine/feedback') return { items: DEMO_FEEDBACK };
  if (pathname === '/api/communities/mine') return DEMO_COMMUNITY_OVERVIEW;
  if (pathname === '/api/domains') return DEMO_DOMAINS;

  if (pathname === '/api/featured/mine') return DEMO_FEATURED_SETTINGS;
  if (pathname === '/api/broadcasts') return { broadcasts: DEMO_BROADCASTS };
  const broadcastMatch = pathname.match(/^\/api\/broadcasts\/([^/]+)$/);
  if (broadcastMatch) {
    const broadcast = DEMO_BROADCASTS.find((row) => row.id === broadcastMatch[1]);
    if (broadcast) return { broadcast };
  }

  if (pathname === `/api/workspaces/${DEMO_PROJECT_ID}/members`) return DEMO_WORKSPACE_MEMBERS;
  const workspaceMemberMatch = pathname.match(
    new RegExp(`^/api/workspaces/${DEMO_PROJECT_ID}/members/([^/]+)$`),
  );
  if (workspaceMemberMatch) {
    return demoWorkspaceMemberDetail(decodeURIComponent(workspaceMemberMatch[1]));
  }

  const subscriberMatch = pathname.match(/^\/api\/waitlists\/([^/]+)\/subscribers\/([^/]+)$/);
  if (subscriberMatch) {
    return DEMO_SUBSCRIBER_DETAILS[subscriberMatch[2]];
  }
  const waitlistMatch = pathname.match(/^\/api\/waitlists\/([^/]+)$/);
  if (waitlistMatch) {
    return DEMO_WAITLIST_CONFIG[waitlistMatch[1]];
  }

  return undefined;
}
