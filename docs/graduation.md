# Graduation — Preview → Production

> **Update 2026-11-01:** the lifecycle is now two stages, **Collect → Live**.
> Preview was removed, `projects.phase` was dropped, and the graduate/reopen
> endpoints were replaced by `PATCH /api/projects/:id/stage`. A private beta is
> now the community's visibility setting, not a workspace stage.
>
> **Update 2026-11-05:** waitlists keep collecting signups after Live. They no
> longer swap the form for a “Get started” CTA. The rest of this document is the
> original design record.

> The fourth act: a workspace's community stops being a beta board and becomes the
> product's feedback loop. One project, one member identity, one URL — two chapters.

**Status:** G0 + G1 shipped 2026-10-11. `projects.phase` / `graduatedAt` (migrations
0057, 0058), graduate/reopen endpoints with the "We're live" changelog entry, the
sidebar Production/Preview toggle (wired to the graduation popup), the Launch
settings tab, the
phase-aware waitlist CTA ("Get started" + "Join the community"), and founding-member
badges on the public member wall. G2 (member-facing feedback loop) and G3 (portal
phase-awareness) are still open. **Decided:** 2026-10-09.

## Locked decisions

- **Two phases on the workspace:** `preview` → `production` (stored on `projects`).
- **The waitlist survives graduation.** Its page stays published at the same URL;
  the subscribe form becomes a "Get started" CTA plus a "Join the community" link.
- **Full feedback loop in the MVP:** member submission → public votes → owner triage
  → visible status → roadmap → changelog → notify.
- **Reversible.** Changing phase changes copy and defaults, never data.

## Why

Kanzen §5 says *"your queue becomes a community, and your community becomes your
beta."* It never says what happens after the beta ends. That gap is churn: after
launch, the waitlist is done and the community has no job. Graduation gives it one —
and it is the same loop UserJot sells, minus their drift into support desks, agents
and chat. Waitimo owns *idea → shipped*.

The waitlist is the wedge. The post-launch feedback community is the subscription
that outlives the beta. Graduation is also the natural upgrade conversation
(domain, badge removal, scale, campaigns) — the loop itself stays free (Kanzen §7).

## Lifecycle model

| | Preview | Production (graduated) |
| --- | --- | --- |
| Primary job | Grow the queue | Ship what members ask for |
| Waitlist page | Double opt-in + referrals + position | "Get started" CTA + community link |
| Community focus | Members, announcements, changelog | Feedback board, roadmap, changelog |
| Hero metric | Subscribers, referrals | Members, feedback shipped, votes |
| Referral mechanics | Position boosts + rewards | Retired; Founding badges remain |
| Portal | Applications, review, rewards | What's new, your feedback |

### What survives graduation

Members, posts, comments, votes, groups, changelog, roadmap, announcements, slug,
custom domain, SEO. Referral history becomes permanent **Founding member** recognition
(badges derive from `confirmedAt < graduatedAt`).

## The ceremony (not a toggle)

`POST /api/projects/:id/graduate` runs a guided checklist:

1. Convert confirmed + pending waitlist subscribers → community members (existing
   approve/auto-approve path; per-waitlist choice).
2. Keep the waitlist published, switch its CTA to the product ("Get started" URL)
   plus a link to the community.
3. Stamp `graduatedAt`; grant Founding member badges.
4. Publish a "We're live" changelog entry + announcement, and email members
   (reuse the announcement email path).
5. Flip community defaults: Feedback-first tab order, phase-aware About copy.

A **Reopen beta** action in the workspace's danger zone reverses the phase without
touching data.

## Implementation plan

### G0 — Phase foundation

- `projects.phase` text, default `preview`, `graduatedAt` timestamp + migration
  (`shared/schema.ts`, `migrations/`).
- Shared phase copy map: community tagline/about, waitlist CTA, portal strings,
  project-home tone (`shared/community.ts`, `shared/waitlist.ts`, `shared/portal.ts`).
- Phase in project + public payloads (`server/routes/projects.ts`,
  `server/routes/community*.ts`).
- Sidebar: label the three existing groups — *Pre-launch* (Waitlists, Subscribers),
  *Product* (Feedback, Roadmap, Changelog), *Community* (Groups, Community, Widget)
  (`client/src/components/Sidebar.tsx:53-71`, `NavGroup` at :205).
- Project home phase-aware: stats, CTA, section order (`client/src/pages/HomePage.tsx`).

### G1 — The ceremony

- Graduate + reopen endpoints; transactionally convert subscribers, emit changelog
  entry + announcement, email members.
- Checklist modal in workspace settings (`ProjectSettingsPage.tsx`).
- Waitlist public page: phase-aware CTA (`WaitlistRenderer` / `client/src/components/waitlist/*`).
- Founding member badge on the public board + about page.

### G2 — Feedback loop (the second product)

- Public board gains a first-class **Feedback** tab: member submission (reuses
  `community_posts`, links `community_feedback_items.sourcePostId`), public votes,
  visible status chips (new / planned / in progress / shipped). Closes the gap
  Kanzen §2.4 marks "Missing".
- Status changes flow to the public payload; roadmap and changelog show vote counts.
- Community editor: new **Feedback** settings section; rename **Stacks → Topics**;
  phase-aware About (Launched / Status replace Founded / Access / Referrals).
- **Refactor `CommunityPage.tsx` (3,625 lines) into modules first** — feed,
  board, changelog, roadmap, about, sidebar — before layering this on.

### G3 — Retention

- Portal goes phase-aware: live projects show "What's new / your feedback"; referral
  rewards retire (`client/src/pages/portal/*`).
- Launch-readiness report at graduation (Kanzen D8).
- Founding-member wall; mobile feed search; filter-chip overflow fix.

## UI/UX bottlenecks (audit, current UI)

**Information architecture**

1. Sidebar has 11 items in 3 unlabeled groups (`Sidebar.tsx:53-71`); pre-launch and
   post-launch surfaces render as equals with no lifecycle meaning.
2. "Community" is a nav item, the product area, and the surface; Groups/Widget are
   siblings of the thing they belong to.
3. No phase anywhere in the UI — nothing to graduate *from*; the community editor
   (`sections / stacks / brand / integrations / publish`) has no feedback config.

**Public board (the storefront)**

4. Private-gate copy is beta-only: "Sign in with the waitlist account you got after
   confirming your email" (`PublicCommunityPage.tsx:88`).
5. `ctaLabel` ("Join community") exists in `CommunityConfig` (`shared/community.ts:53`)
   but is unused — guests get no persistent Join/Get-started CTA, only a hidden
   avatar sign-in.
6. About details are beta-framed: Founded / Members / Access: *Approval required* /
   Participation / Referrals (`CommunityPage.tsx:3310`).
7. No member-facing Feedback tab, no public vote/status loop — owners triage in
   `CommunityFeedbackPage`, members only see a generic Stream. Biggest gap.
8. "Top referrers" dominates the feed sidebar (`CommunityPage.tsx:1504`) —
   irrelevant post-graduation.
9. Mobile: no feed search (only `md:block`, `CommunityPage.tsx:3145`); filter
   chips overflow with no affordance (visible in `community-page-mobile.png`).

**Member portal**

10. Portal is waitlist-era: "In review", "Applications", "Rewards", "No waitlists
    yet" (`PortalOverviewPage.tsx`). A graduated member needs the product, not
    referral progress.

**Design vs build mismatch**

11. Mockups (`community-page-*.png`) show **About / Feed / Leaderboard / Members**;
    the shipped renderer has **Feed / Changelog / Roadmap / About** (+Groups).
    Recommendation: adopt the shipped IA plus **Feedback**, and retire standalone
    Leaderboard/Members tabs (members already live on About; leaderboard becomes the
    founding wall). Build one IA, not two.

**Quick wins:** rename Stacks → Topics, nav group labels, mobile feed search, real
guest CTA.

## Out of scope (say no, per Kanzen §9)

Support tickets, AI agents, live chat, a general-purpose community platform. The
loop is idea → vote → roadmap → changelog → notify, and nothing else.
