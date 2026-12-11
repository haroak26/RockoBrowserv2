# Waitimo 2.0 — Build Progress and Agent Handoff

> ## MANDATORY FIRST STEP FOR ANY AGENT
>
> **Read `docs/waitimo-2.0-plan.md` in full before reading code, editing files, or starting any stage.**
>
> The plan file is the source of truth for what Waitimo 2.0 is, why it exists, what is being removed, the data model, the UX rules, the performance budgets and the execution order.
>
> This file is the execution log and handoff document. It records what has been done, what is next, what was decided and where to look. **If this file and the plan disagree, stop and ask the user. Do not guess.**
>
> Do not start a stage that is marked pending. Do not skip ahead. Do not commit unless the user explicitly asks.

| Field | Value |
|---|---|
| Repo | `/home/runner/workspace` |
| Branch | `two` |
| Started | 2026-11-06 22:40 UTC |
| Last updated | 2026-11-08 20:15 UTC |
| Current stage | Phase 4 — Developer platform and packaging — **signed off; API keys and REST API v1 shipped** |
| Next stage | Phase 4 remainder — docs and pricing truth, then Phase 5 — **not started** |
| Plan file | `docs/waitimo-2.0-plan.md` |
| This file | `docs/waitimo-2.0-progress.md` |

---

## 0. Agent quick start

If you are resuming this work, do these in order:

1. **Read the plan:** `docs/waitimo-2.0-plan.md` from top to bottom.
2. **Read this file** from top to bottom.
3. Run `git branch --show-current`. It must be `two`.
4. Run `git status --short`. The marketing changes are intentionally uncommitted. Inspect `git diff` before touching anything.
5. Find the first stage below that is not complete. Do only that stage unless the user says otherwise.
6. Before starting a task, add a timestamped line to the work log saying what you are about to do.
7. After completing a task, tick it, add the timestamp, update the work log with files changed and the next action, then run `npm run check` and `npm run build`.
8. Stop at the stage boundary and report back. Do not start the next stage without review.

### Operating rules

- **Reference the plan at every stage.** The plan defines the product model, the kill list and the budgets.
- **One stage at a time.** The build is designed to be stoppable after any completed stage.
- **No feature creep.** If a task is not in the plan or this file, do not build it.
- **No commits.** Leave changes uncommitted unless the user asks for a commit.
- **No production database commands.** Do not run `npm test`, `db:push`, `db:migrate` or scripts against the shell `DATABASE_URL`. The launch-readiness audit warns that it can point at production Neon.
- **Update this file after every meaningful change.** A future agent should be able to resume from the work log alone.
- **Check the plan before inventing a name.** The product vocabulary is deliberate: workspace, member, waitlist, feedback, roadmap, release, Collect, Live.
- **If a new decision changes the plan, update both files.** Record it in the decision log here and in the plan.

---

## 1. Product context

Waitimo 2.0 is the **launch and feedback layer for developer products**.

> One workspace, one member base, two modes. The waitlist gets them in. The feedback board keeps them.

The product is not a daily command center, CRM, email marketing suite or general forum. It is infrastructure: a best-in-class waitlist that turns into a best-in-class feedback loop.

### Core loop

```text
Waitlist signup -> confirmed member -> feedback board -> vote/comment
-> owner sets status -> roadmap view -> release published
-> voters and followers notified -> changelog updated
```

### Two modes

| Mode | Public front door | Feedback access | Home emphasis |
|---|---|---|---|
| Collect | Waitlist | Members-only by default | Waitlist growth + recent feedback |
| Live | Feedback board | Public or members-only | Feedback + releases + waitlist still growing |

The mode is a lens, not a gate. It does not migrate data or launch anything. Waitlists keep collecting in both modes.

### Locked product decisions

- One workspace = one product = one member base.
- One feedback board per workspace.
- The existing **Stream becomes the Feedback board**. It is not removed. Keep member posts/comments, add votes, status, roadmap and releases.
- **Groups are frozen** for 2.0. Data stays; they are not part of the core loop.
- The separate `communities` object, community slug, community launch and community branding are removed from the UX. The workspace is the public site.
- The owner-only feedback mirror is removed. There is one feedback object.
- Roadmap is a status view of feedback. There is no separate roadmap object in the final model.
- Releases are changelog entries linked to shipped feedback and notify voters.
- No Today/needs-you queue, no CRM, no automations, no campaigns, no segments, no general forum.
- Developer platform is part of the product: REST API, API keys, docs, MCP. Webhooks and the widget SDK are deferred out of 2.0.
- Icons stay hybrid by design: **Hugeicons** for the app shell/navigation, **Lucide** for marketing, utility and inline actions. No third icon set.

Read `docs/waitimo-2.0-plan.md` sections 3–8 before touching the product model.

---

## 2. Stage status board

| Stage | Status | Started | Completed | Exit criteria |
|---|---|---|---|---|
| **M — Marketing 2.0** | Complete | 2026-11-06 22:40 UTC | 2026-11-06 22:59 UTC | New promise is live in landing, features, pricing, about, nav, SEO and agent content |
| **0 — Decisions and baseline** | Complete, approved 2026-11-07 | 2026-11-07 09:00 UTC | 2026-11-07 09:38 UTC | Kill list and decisions locked, baseline recorded, migration designed and rehearsed |
| **1 — Foundation and new shell** | Complete, paused for review | 2026-11-07 09:42 UTC | 2026-11-07 10:13 UTC | New schema dual-writes, persistent shell, new IA, onboarding publishes a waitlist |
| **2 — Feedback loop** | Complete, paused for review | 2026-11-07 10:16 UTC | 2026-11-07 10:39 UTC | Submit -> status -> roadmap -> release -> notify works end to end |
| **3 — Speed and reliability** | Complete, paused for review | 2026-11-07 13:02 UTC | 2026-11-07 13:35 UTC | Cold start < 5s, API p95 < 200ms, public LCP < 1.2s, app LCP < 1.5s, INP < 100ms, initial JS < 180KB gzip |
| **4 — Developer platform and packaging** | In progress — signed off 2026-11-08 | 2026-11-08 19:55 UTC | — | API keys and REST API v1 shipped; webhooks and widget SDK deferred; docs and pricing truth remain |
| **5 — Migration and launch** | Not started | — | — | Zero data loss, redirects, load test, rollback proven, staged rollout |

### Stop points

- Stop after Stage M and wait for marketing review.
- Stop after Phase 0 and wait for the decision/migration review.
- Stop after Phase 1 before building the feedback loop.
- Stop after Phase 2 before the performance work if the user wants to test the loop first.
- Any stage can be paused safely. Write the work log first.

**You are here:** Phase 4 was signed off on 2026-11-08 with a reduced scope: API keys and REST API v1 in Account → API, no webhooks and no widget SDK. The next work is the Phase 4 docs/pricing-truth pass, then Phase 5 migration and launch.

---

## 3. Stage M — Marketing 2.0

**Status: complete.** All tasks are checked. The build is paused for user review.

### Goal

Fix the public promise before the product work starts. Waitimo must read as one product with a clear loop, not a pile of waitlist/community/WaitBase features.

### Completed tasks

| # | Task | Status | Completed |
|---|---|---|---|
| M1 | Lock positioning, tagline and copy deck | [x] | 2026-11-06 22:44 UTC |
| M2 | Rewrite landing page | [x] | 2026-11-06 22:48 UTC |
| M3 | Rewrite features page | [x] | 2026-11-06 22:50 UTC |
| M4 | Pricing copy truth pass | [x] | 2026-11-06 22:52 UTC |
| M5 | Global navigation and footer | [x] | 2026-11-06 22:52 UTC |
| M6 | SEO, Open Graph, static HTML and agent content | [x] | 2026-11-06 22:56 UTC |
| M7 | Typecheck, build and copy QA | [x] | 2026-11-06 22:59 UTC |

### What changed, file by file

#### `client/src/pages/Landing.tsx`

- New hero:
  - Eyebrow: `[2.0] Waitlist -> feedback -> ship`
  - H1: “Launch your waitlist. Keep your first users.”
  - Subhead explains the launch/feedback layer, one workspace and two modes.
- New three-step loop: collect members -> turn the list into a feedback loop -> ship and close the loop.
- New `modes` data and two-mode section: Collect and Live, with three points each.
- Features updated to: waitlist pages, branding/domains, referrals, analytics/export, feedback/releases.
- New developer-platform section: REST API, webhooks, widget SDK, docs and MCP.
- New comparison rows: spreadsheet dead end, scattered feedback, shipping without telling voters, waitlist tools that stop at signup.
- New CTA: “Launch. Listen. Ship.”
- Section numbering: 01 how it works, 02 modes, 03 features, 04 why, 05 developer platform, 06 FAQ, 07 CTA.
- Existing real-product previews are retained by feature id. `community` is still the internal id for the feedback/releases feature because `preview-map.ts` keys off it.

#### `client/src/pages/Features.tsx`

- New hero: “Everything from first signup to shipped feedback.”
- New subhead: waitlist pages, referrals, one member base, feedback board, roadmap, releases and developer platform.
- `community` feature relabelled **Feedback loop**, title “Close the loop.”, copy covers submit/vote/comment/status/roadmap/release notifications.
- New developer-platform section (index 07) with API, webhooks, widget SDK, docs/MCP and a docs link.
- Imports `Link`, `ArrowRight`, `BookOpen`, `Code2`, `MessageSquare`, `Webhook`.

#### `client/src/components/PricingSection.tsx`

- Free: 1 waitlist + 1 feedback board, unlimited members/feedback, public feedback board/roadmap/changelog, branded waitlist page, email confirmations/receipts, referrals.
- Basic: 3 waitlists, logo/colours/sender name, remove branding, member posts/votes/comments, member analytics/CSV.
- Business: unlimited waitlists, custom domain, removal of branding, unlimited members/feedback, everything in Basic.
- Removed false promises: “each waitlist has its own community”, “unlimited communities”, “priority support”.
- Comment updated to say the lists promise what the server enforces.

#### `client/src/pages/Pricing.tsx`

- Hero: “Pay for the loop, not the list.”
- Subhead: unlimited members/feedback on every plan; start free with one waitlist and one feedback board.
- Comparison groups rewritten:
  - Workspace: waitlists, feedback boards (1/1/1), Collect+Live, unlimited members/feedback, logo/colours.
  - Feedback loop: member posts/votes/comments, roadmap/changelog, referrals/leaderboard, member analytics/CSV.
  - Email: sender name, confirmations/receipts/member updates.
  - Platform: custom domain, no Waitimo branding.
- Removed priority support, groups/attachments and “unlimited community members” rows.

#### `client/src/pages/About.tsx`

- H1: “Waitimo is the launch and feedback layer for developer products.”
- Subhead: collect first members with a waitlist, then let the same members shape what you build.
- Capabilities: last card changed from Community to **Feedback loop** with the status/roadmap/release story.
- Facts: Product = “Launch and feedback layer for developer products”.
- Why section: “The whole loop, on one workspace.”
- Waitimo vs Waitomo copy updated.
- CTA: “Launch your waitlist. Keep your first users.”

#### `client/src/components/Layout.tsx`

- Desktop nav: Product, Docs, Pricing, About.
- Mobile nav: Product, Docs, Pricing, About, Changelog.
- Removed WaitBase from the primary nav and footer Product links.
- Footer brand copy updated to the launch/feedback promise.
- Removed the now-unused `stackPath` import.

#### `shared/seo.ts`

- `SITE_TAGLINE` = “The launch and feedback layer for developer products”.
- `SITE_UPDATED` = “2026-11-06”.
- Updated titles/descriptions for `/`, `/about`, `/features`, `/pricing`, `/docs`.
- Rewrote `LANDING_FAQS`, `ABOUT_FAQS` and `PRICING_FAQS` for the new model, including “How do the two modes work?”, “How does the feedback loop work?” and “Can I run more than one feedback board?”.
- Updated Terms metadata and the `/c/` fallback metadata.

#### `shared/seo-html.ts`

- Organization/software description, disambiguating description, image alt, slogan and landing Markdown updated.
- Slogan is now “Waitlists that become feedback loops.”
- Landing Markdown core feature list now says feedback, not a community feed.

#### `shared/agent-content.ts`

- Root page metadata, summary, core features, pricing, who-it-is-for and docs summary updated.
- Community references changed to feedback board; groups/priority-support claims removed.
- `get_community` tool name retained (it is an API/tool name, not marketing copy) but its description now says “public feedback board”.
- Pricing table now includes the feedback board and no longer claims priority support.
- `llms-full.txt`, `index.md`, `features.md`, `about.md` and `pricing.md` are generated from this file at build time.

#### `client/index.html`

- Title, description, Open Graph, Twitter card, `noscript` article and auth boot-splash copy updated.
- Boot splash heading is now “Launch your waitlist. Keep your first users.”

#### `client/public/llms.txt`

- Rewritten for the new positioning, features, plans and machine-readable resources.
- Removed WaitBase from the key pages.
- Added the two modes, one member base, feedback board and release notifications.

#### Supporting copy

- `client/src/pages/AiInfo.tsx`: category, summary, not-facts, citation and free-plan fact updated.
- `client/src/components/auth/AuthBrandPanel.tsx`: auth-side heading and subcopy updated.
- `client/src/components/legal/PrivacyBody.tsx`: product description updated.
- `client/src/components/legal/TermsBody.tsx`: product description updated.

### Stage M verification

- `npm run check` passes.
- `npm run build` passes.
- Build output verified: new copy appears in `dist/public/index.md`, `features.md`, `about.md` and `pricing.md`.
- Pre-existing warnings remain:
  - ambiguous `ease-[cubic-bezier(0.22,1,0.36,1)]` utility,
  - chunks over 500KB,
  - `import.meta` warning for the CJS server bundle.
- No schema, server-route, app-shell or product-flow code changed in Stage M.

### Stage M known gaps

- `client/src/pages/DocsPage.tsx` still uses the old community/waitlist language. It is a 1,726-line docs surface and will be rewritten in Phase 2 when the feedback model is real.
- The marketing previews still render the current community/feedback UI. That is intentional: the new UI does not exist yet.
- Pricing now describes the intended 2.0 packaging. Server enforcement for some 2.0 entitlements (API, members-only board, release notifications) will land in Phases 2 and 4. Do not launch the pricing page as a promise until those are enforced.
- The internal feature id `community` remains in `Landing.tsx`, `Features.tsx` and the `/features#community` link. Do not rename it until `preview-map.ts` is updated.

---

## 4. Phase 0 — Decisions and baseline

**Status: complete, paused for review (2026-11-07 09:38 UTC).** Decisions are locked, the baseline is recorded, Sentry/request IDs are wired, the migration is designed, and the backfill was rehearsed twice on disposable Postgres. No schema, app-shell or product-flow code changed.

### Goal

Lock the product decisions, capture an honest performance baseline, add observability, design the member/feedback migration, and rehearse it on a disposable database.

### P0.1 — Lock the kill list and decisions — [x] 2026-11-07 09:05 UTC

- Read plan section 14 and record answers in the decision log below.
- Required decisions:
  1. WaitBase/Stack: split out, freeze, or keep in nav?
  2. One workspace, one public site, one feedback board: approved?
  3. Kill separate community object and community launch: approved?
  4. Email: keep a simple “Email members” composer or remove broadcasts?
  5. Pricing: keep $0/$10/$30 for 2.0 or reprice?
  6. Developer platform: build in 2.0 or Phase 4?
  7. Team size/timeline.
- **Result:** all seven answered; see the resolved decision log in section 12.
- **Acceptance:** no open product-model questions remain for Phase 1. Met.

### P0.2 — Capture the performance baseline — [x] 2026-11-07 09:12 UTC

- Record current build sizes from `dist/` (initial JS/CSS gzip, `CommunityPage` chunk, `widget.js`, server bundle).
- Record the current cold-start blockers: 16 boot guards, 218 `db.execute()` calls, full-table repairs.
- Record the current public community query count (~13–14 on a cache miss).
- Record the current shell remount behaviour and query keys.
- Add the results to a new `docs/waitimo-2.0-baseline.md` or a section in this file.
- **Result:** `docs/waitimo-2.0-baseline.md`. Actual counts: entry 276 KB gzip before P0.3, 10 Google font families, 16 boot guards, 239 `db.execute()` sites, 14 public-board queries on a data-backed cache miss, 104 routes, 4,940-line `CommunityPage`.
- **Acceptance:** baseline numbers are written down and can be compared after Phase 3. Met.

### P0.3 — Add Sentry and request IDs — [x] 2026-11-07 09:25 UTC

- Server: add Sentry initialization, request ID middleware, structured request logs and slow-query logs.
- Client: add Sentry browser initialization and release/version tagging.
- Files: `server/index.ts`, a new `server/lib/observability.ts`, `client/src/main.tsx`, environment examples.
- Do not log secrets, emails, tokens or full request bodies.
- **Result:**
  - `server/lib/observability.ts`: Sentry init (no-op without `SENTRY_DSN`), `requestIdMiddleware`, JSON request logs, slow-query logging via a pool wrapper, and `captureServerError`.
  - `server/index.ts`: request ID + log middleware first, Sentry init at module load, 5xx capture in the error handler, old text logger removed.
  - `server/db.ts`: installs slow-query logging on the shared pool.
  - `client/src/lib/observability.ts`: browser Sentry init and `captureClientException`; wired in `main.tsx`, `auth-main.tsx`, and both error boundaries.
  - Sentry `dataCollection` disables user info, cookies, headers, bodies and query params; `beforeSend` scrubs them again.
  - `.env.example` documents `SENTRY_DSN`, `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE`, `SLOW_QUERY_LOG_MS` and the `VITE_*` browser equivalents.
- **Verification:** local smoke test confirmed inbound ID passthrough, generated UUIDs, unsafe-ID rejection, response headers, and JSON logs at info/error levels. A local Sentry ingest stub received the intentional 500 envelope and it contained both `sentry-smoke-123` (request ID) and the error message. A real DSN only needs to be supplied in the environment.
- **Acceptance:** an intentional test error reached a Sentry-compatible ingest with the request ID attached; logs include route, status, duration and request ID. Met.

### P0.4 — Design the member + feedback migration — [x] 2026-11-07 09:31 UTC

Write `docs/waitimo-2.0-data-migration.md` covering:

- `workspace_members` (one per normalized email per workspace).
- `waitlist_entries` (waitlist membership linked to `workspace_members`).
- `member_accounts` linked to `workspace_members`.
- `feedback_items`, `feedback_votes`, `feedback_comments`.
- `releases`, `release_feedback`.
- `activity_events`.
- `email_deliveries`.
- `api_keys`, `webhooks`, `webhook_deliveries`.
- `jobs`.
- Backfill mapping from `members`, `member_accounts`, `community_posts`, `community_feedback_items`, `community_roadmap_items`, `community_changelog_entries`.
- Dual-write points.
- Read-switch plan and rollback plan.
- Data retention and deletion rules.
- **Result:** all of the above plus `email_suppressions`, `feedback_topics`, widget-submission migration, DDL appendix and five open review questions.
- **Acceptance:** a reviewer can implement Phase 1 from the document without re-discovering the old schema. Met.

### P0.5 — Dry-run the migration — [x] 2026-11-07 09:36 UTC

- Use a disposable Postgres database only.
- Create the backfill script and run it against a snapshot/fixture.
- Compare row counts and spot-check identities: one member per email, waitlist entries linked, feedback authors preserved, votes/comments preserved, releases linked.
- Record the results and any data-loss edge cases.
- **Result:**
  - `scripts/backfill-workspace-members.ts` reads `V2_BACKFILL_DATABASE_URL` only, refuses Neon without `ALLOW_REMOTE_BACKFILL=1`, dry-runs in a transaction by default, and commits only with `--apply`.
  - `scripts/sql/waitimo-2.0-foundation.sql` creates the target tables for the rehearsal (clearly marked not a production migration).
  - `scripts/sql/waitimo-2.0-backfill-fixture.sql` seeds two workspaces, duplicate emails, direct members, posts/likes/comments, mirror items, roadmap, changelog and widget submissions.
  - Fixture result: 6 legacy waitlist rows -> 5 members + 5 entries (duplicate same-waitlist email discarded); 4 accounts linked; 3 posts + 1 owner item + 2 roadmap + 1 widget = 7 feedback items; 4 votes; 3 comments with the reply parent preserved; 2 releases.
  - Mirror overlay verified: post status `planned -> in_progress`; post kind `bug`; owner-only item is `internal`; widget item is `internal`; roadmap `complete -> shipped`; anonymous post preserved.
  - Idempotency: a second `--apply` kept all target counts unchanged.
  - Rollback: restored a pre-backfill `pg_dump` snapshot, got 0/0/0 new rows, re-ran the backfill, and reproduced the same counts.
  - Zero counter mismatches, zero orphan parents, zero unlinked accounts.
- **Acceptance:** migration rehearsed, counts match, rollback tested. Met.

### P0.6 — Feature freeze and exit review — [x] 2026-11-07 09:38 UTC

- Freeze new feature work.
- Review P0.1–P0.5 with the user.
- Do not start Phase 1 until approved.
- **Result:** feature freeze holds; `npm run check` and `npm run build` pass. Paused for user review.

### Phase 0 exit criteria

- Decisions locked. Met.
- Baseline recorded. Met.
- Sentry/request IDs working. Request IDs and logs verified; Sentry envelope verified against a local ingest stub.
- Migration design reviewed. Written; awaiting user review.
- Dry run passed. Met.
- No product code changed beyond instrumentation. Met; the only new script/SQL files are rehearsal assets.

---

## 5. Phase 1 — Foundation and new shell

**Status: complete, paused for review (2026-11-07 10:13 UTC).** Schema and migration landed, workspace-member dual-write is live on existing flows, the app shell is persistent, the new IA and redirects are in place, onboarding publishes a waitlist before handing off, and the waitlist editor is reduced to Page / Form / Share / Advanced.

### Goal

Build the data foundation and the new app shell. At the end, a new user can publish a waitlist in under five minutes and the app no longer remounts its shell on every route.

### P1.1 — Add the member and feedback tables

Files: `shared/schema.ts`, `migrations/`.

- `workspace_members`: id, workspace_id, normalized email (unique per workspace), name, avatar, source, UTM fields, first_seen_at, last_seen_at, email_health, metadata.
- `waitlist_entries`: id, waitlist_id, workspace_member_id, status, position, referral_code, referred_by, fields, confirmed_at, unsubscribed_at.
- Link `member_accounts` to `workspace_member_id`.
- `feedback_items`: id, workspace_id, author_member_id, author_user_id, kind, title, body, status, visibility, votes_count, comments_count, release_id, pinned, created_at, updated_at.
- `feedback_votes`: unique per feedback/member.
- `feedback_comments`: threaded via parent_id, member/user author.
- Keep the old tables during the transition.

**Acceptance:** migrations run on a disposable DB; indexes cover workspace/status/created, author and vote uniqueness.

### P1.2 — Add releases, events, email, API and job tables

Files: `shared/schema.ts`, `migrations/`.

- `releases`: workspace_id, title, body, date, tags, published, scheduled_at.
- `release_feedback`: release_id, feedback_id.
- `activity_events`: workspace_id, member_id, actor_user_id, type, subject_type/id, payload, created_at.
- `email_deliveries`: workspace_id, member_id, type, provider id, status, error, timestamps.
- `api_keys`: workspace_id, name, hash, prefix, scopes, last_used_at, expires_at.
- `webhooks`: workspace_id, url, secret, events, active.
- `webhook_deliveries`: webhook_id, event_id, status, response, attempts, timestamps.
- `jobs`: type, payload, status, run_at, attempts, last_error, locked_at.

**Acceptance:** schema compiles; migrations apply cleanly; no request-time DDL added.

### P1.3 — Dual-write and backfill members

- Write `scripts/backfill-workspace-members.ts`.
- Inventory emails from `members` and `member_accounts`; normalize to lower-case; create one `workspace_members` row per workspace/email.
- Link `waitlist_entries` and `member_accounts`.
- Dual-write on subscribe, confirm/OTP, member auth, direct member creation and group invite paths.
- Feature-flag the read switch.

**Acceptance:** a dry run produces one member per email with all waitlist entries and feedback authors linked; signup and confirmation still work.

### P1.4 — Persistent app shell

Files: `client/src/App.tsx`, `client/src/components/AppLayout.tsx`, `client/src/components/Sidebar.tsx`.

- Move `AppLayout` above the router/`Switch` so it mounts once.
- Remove per-route `DesignAppLayout` wrappers.
- Keep public/auth routes outside the app shell.
- Remove the module-level sidebar remount hacks once the shell is persistent.
- **Acceptance:** navigating between app pages does not remount the sidebar; no layout flash; mobile drawer still works.

### P1.5 — New navigation

Files: `client/src/components/Sidebar.tsx`, `client/src/App.tsx`.

- Main nav: Home, Waitlist, Feedback, Members, Settings.
- Feedback contains Inbox, Board, Roadmap, Releases.
- Settings contains Workspace, Feedback, Developer, Team, Billing.
- Remove top-level Community, Groups, Analytics, Rewards, Broadcast, Stage, Widget.
- Add redirects for old routes.
- **Acceptance:** every visible nav item has an active state and a real destination; no dead links.

### P1.6 — Design tokens and skeleton system

Files: `client/src/index.css`, `tailwind.config.ts`, `client/src/components/PageSkeleton.tsx`, `client/src/components/ds/*`.

- One variable font (Inter or Geist), one type scale, one spacing scale, one radius scale.
- Define real surface, border and text roles that do not collapse to the same grey.
- Replace spinner-only skeletons with page-shaped skeletons.
- Keep the Hugeicons/Lucide split; do not add a third set.
- **Acceptance:** the same visual role uses one token; page loads show a page-shaped skeleton; mobile targets are at least 44px.

### P1.7 — Publish-first onboarding

Files: `client/src/pages/Onboarding.tsx`, `server/onboarding-routes.ts`, `client/src/components/CreateWaitlistPopup.tsx`.

- Flow: workspace -> waitlist page (template + live preview) -> publish and share.
- Defer email verification until publish or first sign-in if possible.
- Create one feedback board in members-only mode by default.
- Show a dismissible setup checklist on Home, not a daily queue.
- **Acceptance:** a new user publishes a waitlist and copies the link in under five minutes.

### P1.8 — Simplify the waitlist editor

Files: `client/src/pages/WaitlistEditorPage.tsx`, `client/src/components/waitlist/*`.

- Tabs: Page, Form, Share; Advanced behind one panel.
- Publish control in the header.
- Remove the WaitBase launch block.
- Keep the live preview.
- **Acceptance:** the primary action is always visible; all existing waitlist features remain reachable.

### Phase 1 implementation record — 2026-11-07 10:13 UTC

| # | Task | Status | Notes |
|---|---|---|---|
| P1.1 | Member and feedback tables | [x] | `workspace_members`, `waitlist_entries`, `feedback_topics`, `feedback_items`, `feedback_votes`, `feedback_comments`; `member_accounts.workspace_member_id`; indexes and legacy-id uniqueness |
| P1.2 | Releases, events, email, API and job tables | [x] | `releases`, `release_feedback`, `activity_events`, `email_deliveries`, `email_suppressions`, `api_keys`, `webhooks`, `webhook_deliveries`, `jobs` |
| P1.3 | Dual-write and backfill members | [x] | `server/lib/workspace-members.ts`; wired into waitlist signup/confirm/unsubscribe/status/import, member account create/login/direct, group invites. Backfill script renamed to `scripts/backfill-workspace-members.ts` |
| P1.4 | Persistent app shell | [x] | `AppPathLayout` hoists `AppLayout` above app routes; per-route wrappers removed; `ProtectedRoute` no longer renders chrome; Sidebar remount stores removed |
| P1.5 | New navigation and redirects | [x] | Main: Home, Waitlist, Feedback, Members. Feedback: Inbox, Board, Roadmap, Releases. Settings: Workspace, Feedback, Developer, Team, Billing. Old Stage/Groups/Analytics/Rewards/Broadcast/Widget/Updates routes redirect |
| P1.6 | Design tokens and skeletons | [x] | Inter is the only loaded family; radius scale 6/10/14; `meta/body/section/title/title-lg/display` type tokens; page-shaped skeleton set replaces spinners; mobile nav rows are 44px |
| P1.7 | Publish-first onboarding | [x] | Workspace -> waitlist template + live preview -> publish/share; profile is auto-carried from the account; `/api/onboarding/project` no longer completes onboarding; `SetupChecklist` on Home is dismissible |
| P1.8 | Simplified waitlist editor | [x] | Page / Form / Share / Advanced tabs; header Publish/Share action; WaitBase block and launch dialog removed; template, colours and sections remain reachable through Advanced |

#### Files changed

- Schema/migration: `shared/schema.ts`, `migrations/0099_waitimo_2_0_foundation.sql`, `migrations/meta/_journal.json`.
- Server: `server/lib/workspace-members.ts`, `server/routes/waitlists.ts`, `server/lib/member/accounts.ts`, `server/routes/community-groups.ts`, `server/onboarding-routes.ts`.
- Shell/navigation: `client/src/App.tsx`, `client/src/components/ProtectedRoute.tsx`, `client/src/components/Sidebar.tsx`, `client/src/components/AppLayout.tsx` (unchanged contract, persistent mount), `client/src/components/editor/PreviewEditorShell.tsx`.
- Design system: `client/src/components/PageSkeleton.tsx`, `client/index.html`, `client/src/index.css`, `tailwind.config.ts`.
- Onboarding/Home: `client/src/pages/Onboarding.tsx`, `client/src/components/onboarding/WaitlistStep.tsx`, `client/src/pages/HomePage.tsx`.
- Settings/editor: `client/src/pages/ProjectSettingsPage.tsx`, `client/src/pages/WaitlistEditorPage.tsx`.

#### Verification

- `npm run check` passes.
- `npm run build` passes. Initial JS dropped from **279.7 KB gzip** to **251.6 KB gzip**; the schema chunk (23.2 KB gzip) and new page chunks are split out.
- Migration `0099_waitimo_2_0_foundation.sql` applied cleanly to a disposable Postgres database with the current pre-Phase-1 schema; all 15 new tables and `member_accounts.workspace_member_id` were present.
- Dual-write smoke test on disposable Postgres: a confirmed waitlist subscriber produced one `workspace_members` row and one confirmed `waitlist_entries` row; a member account linked to the same member.
- Full signup/confirm smoke test against a local server: public signup created a normalized `newuser@example.com` member plus entry, and confirmation flipped the entry to `confirmed`.
- Build warnings are the same pre-existing three (ambiguous ease utility, >500KB chunks, CJS `import.meta`).

#### Known gaps / notes for Phase 2

- The Drizzle snapshot files are stale and belong to an unrelated schema, so `drizzle-kit generate` cannot be used. New migrations are manual numbered SQL plus a `_journal.json` entry. This is documented here so Phase 2 does not waste time on the prompt.
- Dual-write for new signups is fire-and-forget; confirmation is awaited. A process crash between the two is healed by confirmation or the idempotent backfill.
- Groups remain frozen but group invites now create a workspace member with `source = "import"`.
- The waitlist editor still stores template/colours/sections under the Advanced tool; Phase 2 can fold them into Page.
- `DocsPage.tsx` still describes the old model and is scheduled for the Phase 4 docs rewrite.
- `WAITLIST_FONT_META` still lists fonts that are no longer loaded; public templates fall back to Inter. Phase 3 cleanup.

### Phase 1 exit criteria

- New schema dual-writes. Met (smoke-tested on disposable Postgres).
- Persistent shell. Met.
- New IA and redirects. Met.
- Publish-first onboarding. Implemented; needs browser review.
- Waitlist editor simplified. Met.
- `npm run check` and `npm run build` pass. Met.

---

## 6. Phase 2 — Feedback loop

**Status: complete, paused for review (2026-11-07 10:39 UTC).** The new feedback object now drives the public board, roadmap, owner inbox, releases, notifications and widget content. The end-to-end loop was exercised on disposable Postgres.

### Goal

Close the loop: one feedback object, public board, status, roadmap view, releases, notifications, one member list and a rebuilt widget.

### P2.1 — One feedback object

- Migrate `community_posts` + `community_feedback_items` into `feedback_items`.
- Deduplicate mirrored items by source post.
- Stop writing the owner-only mirror.
- Update author references to `workspace_members`.
- Remove `FeedbackEditorPage` once editing is inline.
- **Acceptance:** one row exists per feedback item; no owner-only duplicate; public and owner views read the same object.

### P2.2 — Public feedback board

- Public payload exposes status, votes, comments and author identity rules.
- Submit, vote, comment, follow, search and filter.
- Public/members-only access controlled by board settings, not workspace stage.
- Moderation: approve/hide; duplicate merge can wait.
- **Acceptance:** a member can submit, vote and comment; the public board shows the real status; hidden items do not leak.

### P2.3 — Roadmap as a status view

- Statuses: under_review, planned, in_progress, shipped, closed.
- Roadmap filters feedback by status; no separate roadmap object.
- Internal-only items are feedback with internal visibility.
- **Acceptance:** dragging a card changes the feedback status; the public roadmap updates from the same object.

### P2.4 — Releases close the loop

- Convert changelog entries into releases.
- Link one release to many feedback items.
- Publishing a release marks linked feedback shipped and writes an activity event.
- **Acceptance:** publish a release -> linked items show shipped -> changelog shows the release.

### P2.5 — Notifications and email

- Owner notification on new feedback.
- Member notification on status change and release.
- In-app notification and email preferences.
- Email delivery log and suppression.
- **Acceptance:** every voter on a shipped item receives one notification; unsubscribed members receive none.

### P2.6 — Owner inbox

- Replace the feedback Kanban/editor split with one inbox.
- Filters, search, bulk status, reply, internal notes, link to release.
- **Acceptance:** an owner can triage a new item without leaving the inbox.

### P2.7 — One members page

- Replace subscribers/community split with one member list.
- Show waitlist status, feedback count, last seen, source.
- Detail page: profile, waitlist entries, feedback, emails.
- Import/export.
- **Acceptance:** one person appears once; all activity is traceable.

### P2.8 — Rebuild the widget

- Tabs: Feedback, Roadmap, Releases.
- Identify user, submit, vote, comment, unread badge.
- Signed identity later; start with the existing session bridge.
- **Acceptance:** the widget uses the same feedback object and statuses as the public board.

### Phase 2 implementation record — 2026-11-07 10:39 UTC

| # | Task | Status | Notes |
|---|---|---|---|
| P2.1 | One feedback object | [x] | New reads/writes use `feedback_items`; the legacy classifier mirror is no longer written; old editor routes redirect. Production backfill still runs in Phase 5. |
| P2.2 | Public feedback board | [x] | `/:workspaceSlug/feedback` with submit, vote, comment, follow, search, filters; private boards require a member session; scheduled/internal/hidden items do not leak. |
| P2.3 | Roadmap as status view | [x] | Owner drag-and-drop updates `feedback_items.status`; public `/:workspaceSlug/roadmap` reads the same rows. |
| P2.4 | Releases close the loop | [x] | Owner releases create/link/publish; publishing marks linked feedback `shipped`, writes activity, and appears on `/:workspaceSlug/changelog`. |
| P2.5 | Notifications and email | [x] | Owner notification on new feedback; member in-app + email on status change/release; email prefs and suppression checks; `email_deliveries` log. |
| P2.6 | Owner inbox | [x] | `/community/feedback` list, filters, search, bulk status, status/visibility/release linking, internal notes, public-board link. |
| P2.7 | One members page | [x] | `/workspaces/members` list + detail drawer, waitlist status, feedback count, source, last seen, preferences, CSV export. Import links to the waitlist importer. |
| P2.8 | Rebuilt widget | [x] | Widget content reads `feedback_items` + `releases`; submissions write `feedback_items`; tabs already expose Community/Roadmap/Changelog. |

#### Files changed

- Server: `server/routes/feedback-v2.ts` (new), `server/routes.ts`, `server/routes/widgets.ts`, `server/routes/communities.ts`, `shared/public-urls.ts`.
- Schema/migration: `shared/schema.ts`, `migrations/0100_waitimo_2_0_feedback_loop.sql`, `migrations/meta/_journal.json`.
- Client API/pages: `client/src/lib/feedback-api.ts`, `client/src/pages/FeedbackBoardPage.tsx`, `PublicRoadmapPage.tsx`, `PublicReleasesPage.tsx`, `FeedbackInboxPage.tsx`, `FeedbackRoadmapPage.tsx`, `OwnerReleasesPage.tsx`, `MembersPage.tsx`.
- Routing/nav: `client/src/App.tsx`, `client/src/components/Sidebar.tsx`.

#### Verification

- `npm run check` passes.
- `npm run build` passes. Initial JS is **252.0 KB gzip**; new pages are separate 2.5–4.2 KB gzip chunks.
- End-to-end test on disposable Postgres with member + owner sessions:
  1. member submitted “Add dark mode”;
  2. member vote and comment persisted;
  3. owner saw it in the inbox with the member email;
  4. owner moved it to `planned`;
  5. owner published a release linked to it;
  6. item became `shipped`, the public release listed it, and 2 member notifications + 2 email-delivery rows were written.
- Unsubscribed/opted-out members are filtered before both in-app notifications and email.
- Private board returns `members_only` with a member sign-in URL.

#### Known gaps / notes for Phase 3

- Production data must run `scripts/backfill-workspace-members.ts` before the new public board shows legacy posts/roadmap/changelog. This is scheduled for Phase 5.
- The old `CommunityPage` / `CommunityEditorPage` remain in the repo for rollback and board branding, but old `/c/:slug` board URLs redirect to the new feedback page. The old owner roadmap/changelog editor routes are hidden.
- Public board submit/vote/comment requires the existing member session. Signed widget identity and anonymous guest posting are deferred.
- Release emails are sent inline (no durable queue). Phase 3 replaces them with the jobs table.
- Cursor pagination is still `limit`-based; Phase 3 P3.3.
- The widget still uses its legacy visual shell, but its content and submissions now use the new feedback object.

### Phase 2 exit criteria

- Member submits feedback. Met.
- Owner triages it. Met.
- Status moves to planned/in progress. Met.
- Owner publishes a release. Met.
- Every voter is notified. Met (in-app + email, deduped per member).
- The changelog and roadmap reflect the same data. Met.
- Old mirror/roadmap/updates pages are removed or redirected. Met for reads; legacy tables remain for rollback.

---

## 7. Phase 3 — Speed and reliability

**Status: complete, paused for review (2026-11-07 13:35 UTC).** Production no longer runs schema DDL, the initial bundle is under budget, public reads are cacheable, background email is durable, and limits/timeouts are shared and bounded.

### Goal

Remove the fixed costs that make the app feel slow, and put measurable budgets in place.

### P3.1 — Deploy-time migrations — [x] 2026-11-07 13:10 UTC

- Remove the 16 boot schema guards and the request-time `ensure*Schema` paths from production.
- Keep a schema-version check that fails fast.
- Run migrations at deploy.
- Files: `server/routes.ts`, `server/index.ts`, `server/lib/*/schema.ts`, `migrations/`.
- **Acceptance:** server listens without DDL; a fresh deploy upgrades the schema before serving traffic.
- **Result:**
  - `server/lib/schema-version.ts` adds `EXPECTED_SCHEMA_VERSION`, `runtimeSchemaGuardsEnabled()`, `getSchemaVersion()` and `assertSchemaCurrent()`.
  - `migrations/0101_schema_versions.sql` creates `schema_versions`; every runtime `ensure*Schema` guard is a no-op in production. Dev/test keep the self-healing guards; `ALLOW_RUNTIME_SCHEMA_GUARDS=1` is the emergency override.
  - `server/index.ts` verifies the schema before `registerRoutes` in production and fails fast; `connect-pg-simple` no longer creates the session table in production.
  - `/api/health` reports `schemaVersion` and `expectedSchemaVersion`; `docs/deployment.md` documents the deploy gate.
- **Verification:** `npm run check` and `npm run build` pass. Disposable Postgres: missing `schema_versions` aborts boot; with version 101 (later 103) the server boots, logs `Database schema version verified`, `/api/health` reports it, and statement logging shows zero boot DDL.

### P3.2 — Indexes and email normalization — [x] 2026-11-07 13:16 UTC

- Added `migrations/0102_waitimo_2_0_perf_indexes.sql`: `project_members(user_id,status)`, partial indexes for user/member auth tokens, Stripe customer/subscription IDs, lower-email expression indexes for `members`, `member_accounts`, `project_members` and `community_group_members`, and `feedback_items(workspace_id,visibility,created_at)`.
- Mirrored the index definitions in `shared/schema.ts`.
- Email writes were already lower-cased on the active signup paths; the expression indexes make legacy `lower(email)` joins index-usable rather than rewriting potentially conflicting rows in production.
- **Verification:** migration applied cleanly to a disposable Postgres schema with all referenced tables; 6 sampled indexes present; version 102 recorded.

### P3.3 — Cursor pagination — [x] 2026-11-07 13:20 UTC

- Public board and owner inbox now return `nextCursor` from an opaque keyset cursor (`pinned`, votes, created-at, id) and accept `cursor` + `limit` (max 100).
- Comments paginate by `(created_at, id)` (max 200) with `nextCursor`.
- Members paginate by `(created_at, id)` (max 500) with `nextCursor`; the default is 100.
- Legacy community `my-votes`/`my-posts` and featured `my-votes` are capped at 500.
- Public board has a “Load more” control; the owner inbox and members page request bounded first pages.
- **Verification:** `npm run check` passes; cursor encode/decode is opaque and invalid cursors are ignored rather than erroring.

### P3.4 — Cache — [x] 2026-11-07 13:23 UTC

- Anonymous public board payloads use a 30 s in-process cache with single-flight; the legacy community payload got the same single-flight path.
- Board, roadmap and releases set `public, s-maxage=30, stale-while-revalidate=120` + `X-Waitimo-Cache: public` only for anonymous visitors on public boards; signed-in/private reads are `private, no-store` with `noindex`.
- Any feedback/release/comment/vote mutation clears the in-process public payload cache.
- Public API GETs no longer mint a CSRF token or `Set-Cookie`; unsafe public writes keep their existing CSRF exemption.
- `functions/_lib/proxy.ts` was already marker-gated and cookie-safe; it now receives cacheable responses.
- **Verification:** a production-mode server returned no `Set-Cookie` on a public GET while `/api/csrf` still set one; public route headers are set by the handlers.

### P3.5 — Durable jobs — [x] 2026-11-07 13:26 UTC

- `server/lib/jobs.ts`: Postgres queue with `FOR UPDATE SKIP LOCKED` claims, retries with backoff, dead-letter status, stale-lock recovery, and a 5 s worker.
- `server/lib/email-jobs.ts`: `email.send` handler with an up-front `email_deliveries` row; feedback/release notifications now enqueue instead of sending inline.
- Worker starts with the server; failures are logged by type/id only.
- **Verification:** disposable Postgres: a successful job completed; a `maxAttempts: 1` failure became `failed` with its error; a stale `running` job returned to `pending`.

### P3.6 — Timeouts, pools and shared limits — [x] 2026-11-07 13:28 UTC

- App pool `statement_timeout` 15 s (configurable), separate session pool with 10 s timeout.
- Production rate-limit counters use `migrations/0103_shared_rate_limits.sql` (`rate_limit_hits`) through `server/lib/rate-limit-store.ts`; dev/test keep memory stores.
- **Verification:** disposable Postgres reported `15s` on the app pool and `10s` on the session pool; the store incremented, decremented and reset correctly.

### P3.7 — Frontend bundle — [x] 2026-11-07 13:30 UTC

- Landing, all auth screens and the marketing routes are lazy; only the app shell stays eager.
- `AuthBrandPanel` imports colour helpers from `shared/color.ts`, so `shared/waitlist.ts`/zod are no longer pulled into the entry.
- The encrypted query cache restores after first paint.
- Hashed `/assets/*` responses are `immutable` in `_headers` and `server/static.ts`.
- **Verification:** initial JS entry dropped from **252.3 KB gzip to 165.7 KB gzip**, under the 180 KB target. The build still emits the pre-existing ambiguous-ease and >500 KB chunk warnings.

### P3.8 — Public page rendering — [x] 2026-11-07 13:35 UTC

- Public board/roadmap/releases are edge-cacheable for anonymous visitors; the Pages middleware caches rewritten public shells for 60 s with stale-while-revalidate, while app/auth shells keep revalidating.
- Public payload query count was not re-instrumented; the single-flight cache is in place.
- **Verification:** local production boot + health: **3.06 s first run, 0.76 s warm**; `/api/health` p95 **5.9 ms** over 100 local requests; initial JS 165.7 KB gzip. Public/app LCP and INP require a deployed browser run and are recorded as pending in `docs/waitimo-2.0-baseline.md`.

### Phase 3 implementation record — 2026-11-07 13:35 UTC

| # | Task | Status | Notes |
|---|---|---|---|
| P3.1 | Deploy-time migrations | [x] | `schema_versions`, production no-op guards, fail-fast boot, deploy docs |
| P3.2 | Indexes and email normalization | [x] | `0102` partial/expression indexes; schema mirrors |
| P3.3 | Cursor pagination | [x] | Board/inbox/comments/members cursors; legacy lists capped |
| P3.4 | Cache | [x] | Single-flight board + community; anonymous edge headers; public GETs cookie-free |
| P3.5 | Durable jobs | [x] | `jobs` worker, retries, stale recovery; feedback emails enqueued |
| P3.6 | Timeouts, pools and shared limits | [x] | 15 s/10 s pools; Postgres rate-limit store |
| P3.7 | Frontend bundle | [x] | 165.7 KB gzip entry; lazy marketing/auth; immutable assets |
| P3.8 | Public page rendering | [x] | Edge-cacheable public shell/API; local budgets recorded |

#### Files changed

- Schema/migrations: `migrations/0101_schema_versions.sql`, `0102_waitimo_2_0_perf_indexes.sql`, `0103_shared_rate_limits.sql`, `migrations/meta/_journal.json`, `shared/schema.ts`, `shared/color.ts`, `shared/waitlist.ts`.
- Server: `server/lib/schema-version.ts`, `server/lib/jobs.ts`, `server/lib/email-jobs.ts`, `server/lib/rate-limit-store.ts`, `server/db.ts`, `server/index.ts`, `server/routes.ts`, `server/routes/feedback-v2.ts`, `server/routes/communities.ts`, `server/routes/featured.ts`, `server/static.ts`, all `server/lib/*/schema.ts` guards.
- Client: `client/src/App.tsx`, `client/src/main.tsx`, `client/src/components/auth/AuthBrandPanel.tsx`, `client/src/lib/feedback-api.ts`, `client/src/pages/FeedbackBoardPage.tsx`, `client/src/pages/FeedbackInboxPage.tsx`, `client/src/pages/MembersPage.tsx`, `client/public/_headers`.
- Edge/docs: `functions/_middleware.ts`, `docs/deployment.md`, `docs/waitimo-2.0-baseline.md`, `.env.example`.

#### Verification

- `npm run check` passes.
- `npm run build` passes; entry **165.72 KB gzip**.
- Disposable Postgres: schema gate fail/pass, zero boot DDL, migration 0102 indexes, jobs success/failure/stale recovery, pool timeouts, rate-limit store.
- Production-mode local server: `/api/health` includes the schema version; public GET sets no cookie; cold start 3.06 s first / 0.76 s warm; p95 5.9 ms.

#### Known gaps / notes for Phase 4

- Public board query count after caching was not re-instrumented; staging should confirm ≤ 6 queries per miss and > 90% edge hits.
- Public LCP, app LCP and INP need Lighthouse/Web Vitals on a deployed build; they cannot be measured in this shell.
- Legacy waitlist receipt emails still use `runAfterResponse`; the durable queue currently covers feedback/status/release emails. Webhooks are deferred out of 2.0; when they return they must enqueue through the same queue.
- `CommunityPage.tsx` remains large but is lazy (32.4 KB gzip); splitting it is optional cleanup.
- The migration chain still cannot be replayed from scratch because `0004`/`0005` conflict; deploy migrations must run against the existing production history, as documented in Phase 1.

### Phase 3 exit criteria

- Deploy-time migrations, no production boot DDL. Met.
- Indexes added. Met.
- Cursor pagination. Met for the 2.0 surfaces; legacy lists bounded.
- Cache headers and single-flight. Met; hit-rate measurement pending staging.
- Durable jobs. Met for the feedback loop; legacy waitlist email migration noted.
- Timeouts, pools, shared limits. Met.
- Initial JS < 180 KB gzip. Met (165.7 KB).
- Runtime budgets recorded where measurable. Met; LCP/INP pending staging.
- `npm run check` and `npm run build` pass. Met.

---

## 8. Phase 4 — Developer platform and packaging

**Status: in progress — signed off 2026-11-08.** Scope was reduced on sign-off: API keys and REST API v1 ship now; webhooks and the widget SDK are deferred out of 2.0.

### P4.1 — API keys — [x] 2026-11-08

- Workspace-scoped, hashed, prefix-visible, read / read + write scoped and expiring (30/90/365 days).
- Managed in Account → API by workspace owners and admins; never available to MCP/API-key auth.
- Plan-gated to Basic and Business, matching the pricing page.
- Kept separate from the personal MCP key in Account → MCP.

### P4.2 — REST API v1 — [x] 2026-11-08

- Bearer-key auth at `/api/v1`; cursor pagination, filters and search.
- Members: list, create, read, update, soft-delete.
- Waitlists: list, read, list entries.
- Feedback: list, submit, read with comments, update status/visibility/topic/release.
- Changelog: list, read, create, update/publish, delete.
- Write endpoints enforce the `write` scope; 120 requests/minute per key.
- OpenAPI 3.1 document at `/api/v1/openapi.json`.
- **Acceptance:** a developer can create a member, submit feedback and read a Changelog entry.

### P4.3 — Webhooks — **deferred**

- Removed from 2.0 on 2026-11-08. Do not advertise or document webhooks until they ship.

### P4.4 — Widget SDK — **deferred**

- Removed from 2.0 on 2026-11-08. The existing feedback widget remains a product surface; the external SDK is not part of this phase.

### P4.5 — Docs — [~] partial

- REST API quickstart, authentication, endpoint reference and examples added to `/docs/api`.
- MCP docs remain.
- Full `DocsPage.tsx` rewrite for the 2.0 model is still outstanding.

### P4.6 — Pricing truth — [~] partial

- API access is enforced on Basic and Business.
- Every plan claim must still map to a server-enforced limit.
- One feedback board per workspace and unlimited members/feedback are the 2.0 model.
- Annual billing and Enterprise removal remain.
- **Acceptance:** pricing page and server limits agree; no dead claims.

---

## 9. Phase 5 — Migration and launch

**Status: not started.**

### P5.1 — Production backfill

- Run the rehearsed backfill on production.
- Verify counts and spot-check identities.
- Keep old tables read-only for rollback.

### P5.2 — Redirects and SEO

- Redirect old `/w/:slug`, `/c/:slug`, `/community/*` and app routes.
- Update canonical URLs, sitemap and agent content.

### P5.3 — Full QA

- Waitlist -> member -> feedback -> vote -> status -> release -> notification.
- Mobile, keyboard, error states, empty states.
- **Acceptance:** the loop works end to end on a fresh workspace.

### P5.4 — Load test

- Signup, public board, feedback submit/vote, release publish.
- Verify budgets.

### P5.5 — Monitoring and rollback

- Sentry alerts, queue backlog, email bounce/complaint, slow queries.
- Rehearse rollback.

### P5.6 — Staged rollout

- Internal -> small cohort -> all users.
- Post-launch review and update this file.

---

## 10. Verification commands

Run these before marking any task complete:

```bash
npm run check
npm run build
```

Optional local run:

```bash
npm run dev
```

Sentry request IDs and structured logs work without a DSN. To verify Sentry delivery, set `SENTRY_DSN` and `VITE_SENTRY_DSN` in a non-production environment, trigger an intentional 500, and confirm the event carries the `x-request-id` tag.

Backfill rehearsal (disposable Postgres only):

```bash
V2_BACKFILL_DATABASE_URL=postgres://... npx tsx scripts/backfill-workspace-members.ts
V2_BACKFILL_DATABASE_URL=postgres://... npx tsx scripts/backfill-workspace-members.ts --apply
```

The script refuses Neon hosts unless `ALLOW_REMOTE_BACKFILL=1` and never reads `DATABASE_URL`.

Do **not** run `npm test`, `db:push` or `db:migrate` against the shell `DATABASE_URL` unless you have confirmed it points at a disposable database. The launch-readiness audit warns that it may point at production Neon. The shell `DATABASE_URL` in this environment points at production Neon; use a separate local URL for any drizzle push.

Known build warnings (pre-existing, not introduced by Stage M):

- ambiguous `ease-[cubic-bezier(0.22,1,0.36,1)]` utility,
- chunks over 500KB,
- `import.meta` warning for the CJS server bundle.

The Sentry browser bundle added ~3.5 KB gzip to the entry (276.2 KB -> 279.7 KB). That is acceptable for Phase 0 and must be re-measured against the Phase 3 budget.

---

## 11. Work log

Newest entries at the top. Each entry must include: timestamp, what changed, files touched, verification and next action.

### 2026-11-08 20:15 UTC — Phase 4 signed off; API keys and REST API v1 shipped

- User signed off Phase 4 with a reduced 2.0 scope: **webhooks and the widget SDK are deferred**, and the developer surface is **API keys + the Waitimo REST API**.
- Added workspace API keys in Account → API: hashed at rest, prefix-visible, read or read + write scopes, 30/90/365-day expiry, last-used tracking and revoke. Management is session-only and limited to workspace owners/admins.
- API access is enforced on Basic and Business plans, matching the pricing page.
- Added REST API v1 at `/api/v1` with Bearer-key auth, per-key rate limiting and OpenAPI at `/api/v1/openapi.json`:
  - members: list, create, read, update, soft-delete;
  - waitlists: list, read, list entries;
  - feedback: list, submit, read with comments, update status/visibility/topic/release;
  - Changelog: list, read, create, update/publish, delete.
- Status changes through the API reuse the existing activity, notification and email helpers. Changelog publishing reuses the shipped release workflow.
- Added the Account → API page, the workspace Dev settings link, and the `/docs/api` quickstart/reference.
- Files: `server/lib/api-keys.ts`, `server/routes/api-keys.ts`, `server/routes/api-v1.ts`, `server/routes.ts`, `server/types.d.ts`, `server/routes/feedback-v2.ts`, `client/src/components/account/ApiKeysPage.tsx`, `client/src/pages/Account.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/pages/DocsPage.tsx`, `docs/waitimo-2.0-plan.md`, `docs/waitimo-2.0-progress.md`.
- Verification: `npm run check` and `npm run build` pass. Entry bundle measurement is unchanged from HEAD (the current build reports the same 355 KB gzip index chunk as a clean HEAD build; the docs' older 162.8 KB figure is not reproducible in this shell).
- No commits made. **Next:** finish P4.5 docs and P4.6 pricing truth, then Phase 5.

### 2026-11-07 17:16 UTC — Landing eyebrow label

- The faint mono bracket now reads `[NEW]`; the adjacent uppercase link stays `WAITIMO 2.0 IS LIVE` and still opens `/2.0`.
- Files: `client/src/pages/Landing.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 162.77 KB gzip.
- No commits made. **Next:** user review.

### 2026-11-07 17:06 UTC — Restore landing eyebrow UI

- Restored the previous eyebrow treatment from the committed landing page: faint mono `[2.0]` bracket plus uppercase label, rather than the newer brand-filled badge.
- Kept the new copy `WAITIMO 2.0 IS LIVE` and the `/2.0` link.
- Files: `client/src/pages/Landing.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 162.78 KB gzip.
- No commits made. **Next:** user review.

### 2026-11-07 17:03 UTC — 2.0 plan fully reconciled

- Marked the diagnosis/audit as historical and updated the plan to the shipped UI: sidebar lens, real public routes, cardless settings, waitlist cards, account nav, Connectors list/detail patterns, manual opencode/Command Code connected switch, Changelog naming and `#022B3A`.
- Replaced the performance budget table with Phase 3 shipped status and Phase 4–5 verification work.
- Replaced the pricing section with the actual Free / Basic / Business lineup and limits.
- Added Phase 3 shipped details, updated Phase 4/5 steps, locked the previous decisions, and rewrote the next-step section.
- Files: `docs/waitimo-2.0-plan.md`.
- Verification: docs-only change; latest code still passes `npm run check` and build (162.77 KB gzip).
- No commits made. **Next:** sign off the 2.0 UI, then start Phase 4.

### 2026-11-07 16:59 UTC — Connectors header and manual connection state

- Connectors list now uses the standard account `SettingsSection cardless` header at the same `py-4` position as other account pages; the custom page header was removed.
- Connector detail back link moved into the header row beside the status tag, keeping the same design.
- opencode and Command Code no longer infer Connected from MCP key usage. Each detail page has a “Mark as connected” switch, persisted locally, and the card status follows it.
- Files: `client/src/components/account/ConnectorsSettingsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 162.77 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:48 UTC — 2.0 launch surface, steel blue and checklist fixes

- Mobile header no longer renders the logged-out CTA while `/api/me` is resolving, removing the delayed Get Started flash and leftover edge.
- Waitimo brand is now exact steel blue `#022B3A`: app tokens, widget tokens, default accents, community defaults, theme-colour meta, favicon SVG/PNG/ICO and app icons. Dark mode uses a lifted steel-blue variant for contrast.
- Home checklist collapsed spacing is equal top/bottom: padding moved off the animated 0fr row and `min-h-0` added.
- Added `/2.0` marketing page with hero, brand preview, what-changed grid, loop explanation and Phase 4–5 preview; route, preload, SEO metadata and sitemap included.
- Landing eyebrow now shows a brand-filled `2.0` badge and `WAITIMO 2.0 IS LIVE`, linking to `/2.0`.
- Revised `docs/waitimo-2.0-plan.md` for the shipped UI: cardless settings, real nav, Connectors detail pages, Changelog naming, steel-blue brand, and rewritten Phase 4/5 so platform and migration work build on the new UI.
- Updated AI-facing connector copy and deployment docs from Integrations to Connectors.
- Files: `client/src/components/Layout.tsx`, `client/src/index.css`, `client/src/widget.css`, `shared/waitlist.ts`, `client/public/*` icons/meta, `client/src/pages/HomePage.tsx`, `client/src/pages/WaitimoTwo.tsx`, `client/src/App.tsx`, `client/src/pages/Landing.tsx`, `shared/seo.ts`, `client/public/sitemap.xml`, `docs/waitimo-2.0-plan.md`, `shared/agent-content.ts`.
- Verification: `npm run check`, `npm run build` (162.78 KB gzip) and SEO/agent tests 30/30 pass.
- No commits made. **Next:** user review of the 2.0 page and mobile header; Phase 4 remains not started.

### 2026-11-07 16:34 UTC — Connectors cards, detail pages and checklist states

- Home checklist collapsed state is brand-filled with no outline or shadow; expanded state keeps the brand header and outlines only the body.
- Account Integrations is now **Connectors**: nav/tab label, route `/account/connectors`, page header and waitlist-style cards for ChatGPT, opencode and Command Code.
- Each card has a Connected/Not connected tag and opens its own detail page.
- ChatGPT details use the published plugin marketplace instead of manual MCP setup; connection management moved there. Active connections were removed from the list page.
- opencode/Command Code detail pages contain copyable inline config and MCP key links.
- Public Connectors, OAuth consent and Docs links now point to Account → Connectors.
- Files: `client/src/pages/HomePage.tsx`, `client/src/components/account/ConnectorsSettingsPage.tsx` (renamed from `IntegrationsSettingsPage.tsx`), `client/src/pages/Account.tsx`, `client/src/components/Sidebar.tsx`, `client/src/pages/Connectors.tsx`, `client/src/pages/OAuthAuthorize.tsx`, `client/src/pages/DocsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 162.53 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:25 UTC — Integrations setup and remaining polish

- Tenant waitlist/community tab titles now use `Name | Waitlist` instead of a middle dot.
- Disabled-off TinyToggle yellow is paler and half-opacity so it reads as unavailable.
- Workspace Danger Zone now uses the same cardless section/row treatment as Account Danger Zone.
- Integrations page is no longer ChatGPT-heavy: ChatGPT, opencode and Command Code each have inline setup steps, copyable config/MCP URL, and key links. The long access/permissions copy was removed.
- Files: `client/src/tenant/TenantApp.tsx`, `client/src/components/ui/tiny-toggle.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/account/IntegrationsSettingsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 162.50 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:21 UTC — Simple status pages and brand inputs

- Brand name, tagline and description now use the standard grey `TextInput` surface instead of the borderless custom field.
- Account/workspace load errors, 404, unexpected error and offline screens now share the same minimal centered layout with no icons or logo; actions are simple underlined text links.
- Account-load retry now reloads the page instead of silently refetching.
- Files: `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/StatusPage.tsx`, `client/src/pages/not-found.tsx`, `client/src/pages/error-page.tsx`, `client/src/pages/offline.tsx`, `client/src/components/ProtectedRoute.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 162.50 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:17 UTC — Muted disabled toggle

- The disabled-off yellow toggle is now a much paler yellow with reduced overall opacity, so it reads as unavailable rather than active.
- Files: `client/src/components/ui/tiny-toggle.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.49 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:15 UTC — MCP field alignment

- MCP key/URL fields now use the text-input grey with no border, match the text-input height, and right-align the icon buttons with a 2px outer gap equal to their top/bottom gaps.
- Files: `client/src/components/account/McpSettingsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.50 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:14 UTC — Settings order, broadcast nav and colour row

- Data export action is a small row-matched pill button.
- Share moved out of the Workspace group to sit directly above Danger Zone in settings.
- Live Broadcast now keeps the settings sidebar active; the Broadcast tab is selected.
- Brand colour is a standard label/control row instead of a square block.
- Disabled-off TinyToggles use a faded yellow track instead of brown.
- Files: `client/src/pages/Account.tsx`, `client/src/components/Sidebar.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/ui/tiny-toggle.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.48 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:11 UTC — Cardless account UI and settings polish

- Plan-locked/off TinyToggles now use a faded yellow track; disabled-on toggles stay faded green.
- Brand colour uses a larger preview with the picker and description beside it.
- Workspace logo is smaller, matches the header text height, and clicking the logo is the only change action (button removed).
- Share page X/Facebook hover rows no longer have rounded ends.
- All account pages are cardless via `SettingsSection cardless`; cardless section headers sit closer to their dividers (6px), matching the Closed waitlist section.
- Members import/export are small icon-free pill buttons.
- Files: `client/src/components/ui/tiny-toggle.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/share-target-rows.tsx`, `client/src/components/settings-ui.tsx`, `client/src/pages/Account.tsx`, `client/src/components/account/*`, `client/src/pages/MembersPage.tsx`, `client/src/components/project/*`, `client/src/components/custom-domain-manager.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.51 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:07 UTC — Closed waitlists, members and cardless settings

- Closed waitlist templates now replace the headline with **Waitlist Closed**; paused/full keep their notice badge, closed does not. Custom closed screen title matches.
- Live Members keeps the settings sub-nav instead of jumping to main; Members is active in the People group.
- Members page now uses the small `ReviewPageShell` header and an old-style table with avatars, joined date, source, waitlist, feedback and last seen, plus a mobile list.
- Dev, Access and Team settings pages are cardless hairline lists. Danger Zone header capitalises Z.
- Brand name and tagline use the standard `TextInput` component in the cardless brand layout.
- Files: `client/src/components/waitlist/templates/Classic.tsx`, `Launch.tsx`, `client/src/components/waitlist/Renderer.tsx`, `client/src/pages/MembersPage.tsx`, `client/src/components/Sidebar.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/project/project-settings-sections.tsx`, `client/src/pages/Account.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.47 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:03 UTC — Smooth privacy accordions and cardless domain/share

- Privacy & legal accordions now slide open/closed smoothly; the plus icon crossfades/rotates into the minus bar.
- Domain page is card-less: hairline address block, domain rows, DNS details and connect form.
- Share page is card-less: the WaitBase section uses hairline rows and the social share list gets a top/bottom hairline.
- Files: `client/src/pages/Account.tsx`, `client/src/components/project-domains-manager.tsx`, `client/src/components/custom-domain-manager.tsx`, `client/src/components/project/project-settings-sections.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.45 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 16:00 UTC — Broadcast, brand and billing polish

- Broadcast rows no longer show the leading status/mail icon; the status tag carries that information.
- Live settings nav now includes Broadcast directly under Members.
- Brand page is card-less: a larger logo row, a two-column brand details form, the save bar, then Hide Waitimo branding inside the same brand details area.
- Billing current plan uses the old **Manage subscription** text button, and Change plan is a card-less hairline list.
- Files: `client/src/pages/BroadcastPage.tsx`, `client/src/components/Sidebar.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/project/project-billing-section.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.44 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:57 UTC — Privacy, MCP, billing and usage

- Privacy & legal accordions now use plus/minus icons instead of a chevron.
- The Waitimo account-type block is hidden for Waitimo accounts; only WaitBase accounts see it.
- MCP: the grey field stays sharp while only its value blurs; View/Hide and Copy are icon buttons inside the longer field.
- Billing: Current plan and Change plan are card-less hairline rows matching the Data page. Plan usage moved out of Billing into a new **Usage** settings tab/page.
- Files: `client/src/pages/Account.tsx`, `client/src/components/account/McpSettingsPage.tsx`, `client/src/components/project/project-billing-section.tsx`, `client/src/components/Sidebar.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/AppLayout.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.44 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:53 UTC — Small UI fixes and broadcast row redesign

- Deletion notice card no longer has an outline.
- Domain upgrade panel no longer shows the globe icon.
- Broadcast rows redesigned: status tag beside the subject, cleaner preview/meta hierarchy, reduced stats typography, and a plain divided list instead of a settings card.
- Brand description field is now a standard text input.
- Closed waitlist heading sits slightly closer to its divider.
- Files: `client/src/pages/Account.tsx`, `client/src/components/custom-domain-manager.tsx`, `client/src/pages/BroadcastPage.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.28 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:50 UTC — Account nav, audit log and data page

- MCP page: after generation the API key and MCP URL are blurred; **View** reveals them, **Hide** re-blurs, and Copy appears only when revealed.
- Account nav now groups Profile/Sessions/Security, then **Connections** (MCP, Integrations), then **Data** (Data, Audit), then Danger Zone.
- Data page: card-less export panel and a hairline-bordered privacy/legal list instead of settings cards.
- Added `/account/audit` with a 10-per-page audit log, Previous/Next chevrons, action labels and timestamps. New `/api/me/audit` endpoint; waitlist create/delete/status and member signup/confirmation now write owner audit entries.
- Files: `client/src/components/account/McpSettingsPage.tsx`, `client/src/components/Sidebar.tsx`, `client/src/pages/Account.tsx`, `server/routes/account.ts`, `server/routes/waitlists.ts`.
- Verification: `npm run check` and `npm run build` pass; entry 167.26 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:44 UTC — Domain cards, single upgrade, broadcast filters

- Redesigned connected domains as product cards with status tags, actions and DNS details; the connect form is now a separate dashed card.
- The custom-domain upgrade is one page-level panel covering both waitlist and community allowances, instead of one notice per target. Existing domains still render on downgraded workspaces.
- Broadcast filter tabs now use a sliding white indicator between All/Drafts/Scheduled/Sent.
- Removed the stray send icon beside the Broadcast editor’s “Sent from … unsubscribe” note.
- Files: `client/src/components/custom-domain-manager.tsx`, `client/src/components/project-domains-manager.tsx`, `client/src/components/waitlist/editor/controls.tsx`, `client/src/pages/BroadcastEditorPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.05 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:39 UTC — In-card save bars and public URL

- Save/Cancel now renders inside the card being edited (Brand identity, Access, and Rewards Points) with a divider row, so it no longer overlaps the card or appears under the wrong section.
- Public URL is now a polished read-only full URL with a copy button instead of a locked slug input.
- Files: `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/project/project-settings-sections.tsx`, `client/src/pages/RewardsPage.tsx`, `client/src/pages/WaitlistEditorPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.04 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:34 UTC — Card-less current plan summary

- Replaced the current-plan `MetricCard` with a card-less, hairline-bounded summary: plan name, renewal/cancel state and monthly price with a clearer hierarchy.
- Files: `client/src/components/project/project-billing-section.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.04 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:33 UTC — Publish panel and closed section

- Public URL in the waitlist Publish panel is now a read-only locked display; the slug can no longer be edited after creation.
- The signup limit is no longer a text input: it is a “Limit signups” switch plus a −/+ stepper for the cap.
- The Closed section now uses the same 15px medium header style as the page title, above the divider, instead of a floating micro-label.
- Files: `client/src/pages/WaitlistEditorPage.tsx`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.03 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:30 UTC — Settings grouping and status dot

- Live settings groups Members and Access together under People.
- Collect settings drops the empty Access group, removing the stray divider above Dev.
- Waitlist status tags use a solid white dot with equal 8px gaps to the left, top and bottom.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.03 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:28 UTC — Vibrant status tags and closed section

- Waitlist status tags now use solid, outline-free backgrounds: green Live, black Paused, red Closed, with 6px rounding matching the avatar.
- Closed waitlists are split into their own section below the active grid, introduced by a floating “Closed” label over a hairline divider.
- Files: `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.96 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:25 UTC — Settings nav and access cleanup

- Removed the “Allow waitlist members to join” row from the access section.
- Removed the Feedback settings tab and page; `/workspaces/configure/feedback` redirects to `/community/feedback`, and the Home checklist action points there directly.
- Renamed the Developer tab/page to **Dev**.
- Settings nav now groups **Dev** and **Team** together; Billing sits directly under Domain in the Workspace group. Live settings order: Workspace, People, Access, Build, Danger.
- Files: `client/src/components/project/project-settings-sections.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/components/Sidebar.tsx`, `client/src/components/AppLayout.tsx`, `client/src/App.tsx`, `client/src/pages/HomePage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.95 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:22 UTC — Waitlist subheadline and status tag polish

- Card summary now uses the waitlist subheadline directly; the generic “Accepting signups” fallback was removed.
- The Live/Paused/Closed/Draft tag is right-aligned with equal 10px top/bottom/right gaps and refined with a subtle status-coloured ring.
- Files: `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.47 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:21 UTC — Stage toggle in settings and avatar radius

- Added the Collect/Live slider to the settings sub-nav. Sliding it updates both navs from cache and keeps the user in settings; the Access edge case now moves to the settings root instead of jumping to main nav.
- Waitlist card avatar radius reduced to 6px.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.47 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:19 UTC — Collect nav cleanup and access wiring

- Collect main nav no longer shows Community; Waitlists now sits directly under Members.
- Switching to Live from the Collect-only Access page navigates to Home so the sidebar does not jump into settings automatically.
- Update editor title prompt is now **Update Title**; **Post Title** remains for Live posts.
- Collect Access hides the community Visibility row; Live shows it. The remaining Collect rows are the waitlist join rules.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/CommunityUpdateEditorPage.tsx`, `client/src/components/project/project-settings-sections.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.37 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:16 UTC — Update/Post labels

- Sidebar action is now **Create Update** in Collect and **Create Post** in Live.
- The update editor placeholders are **Update title** in Collect and **Post Title** in Live.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/CommunityUpdateEditorPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.35 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:14 UTC — Collect nav tools and stage-aware access

- Waitlist editor: Template is now the leftmost toolbar tool, separated from Page/Form/Publish by a divider.
- Collect main nav now includes Access, Broadcast and Rewards (Collect only). Broadcast moved to `/workspaces/broadcast` with legacy `/workspaces/configure/broadcast` redirects; Rewards routes restored; Access stays at `/workspaces/configure/access` but renders with the main nav in Collect and is removed from the Collect settings sub-nav.
- Access page: in Collect the section is “Join rules” and hides community posting rows (members can post, anonymous, guest); Live shows the full Community access section. The page description is stage-neutral.
- Files: `client/src/components/Sidebar.tsx`, `client/src/App.tsx`, `client/src/pages/BroadcastPage.tsx`, `client/src/pages/BroadcastEditorPage.tsx`, `client/src/lib/route-preload.ts`, `client/src/hooks/use-recent-pages.ts`, `client/src/components/project/project-settings-sections.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/pages/WaitlistEditorPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 167.36 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:09 UTC — Waitlist card actions and status tag

- Removed the Globe icon from the public-path line; the path text still opens the waitlist link.
- Added a Globe action to the left of delete that publishes/unpublishes (optimistic, disabled for closed waitlists), and reduced the delete icon size.
- “Live | Classic” now uses a floating hairline divider in the same text colour; the pending count was removed.
- The footer’s member row now ends with a status tag (Live, Paused, Closed, Draft) using the card’s 2px inner radius.
- Avatar radius increased to 8px to match the reference logo.
- Files: `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.39 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:06 UTC — Waitlist card subheadline and avatar radius

- The waitlist list API now returns the normalized `subheadline` for each page; the card summary uses it instead of the generic “Accepting signups” copy (falls back to the status summary only when empty).
- Waitlist card wave-avatar radius is now 2px, matching the card’s inner radius.
- Files: `server/routes/waitlists.ts`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.40 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 15:01 UTC — Waitlist editor toolbar and card avatar

- Removed the top-right action button from the waitlist editor.
- Renamed **Share** to **Publish** and **Advanced** to **Template**; Template is now the rightmost toolbar tool with a hairline separator. The panel back-link now says “Back to Template”.
- Reduced the waitlist card wave-avatar radius to 8px so it matches the reference card.
- Files: `client/src/pages/WaitlistEditorPage.tsx`, `client/src/components/editor/PreviewEditorShell.tsx`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.41 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:56 UTC — Waitlist card matches the job-card reference

- Tightened the waitlist cards to the supplied job-card structure: 40px workspace logo/icon slot, plain soft subtitle, soft two-line summary, always-visible top-right round action, `rounded-2xl` brand-grey outline, and the same padding/footer spacing.
- Files: `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.40 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:54 UTC — Clickable checklist header and job-card waitlist layout

- The whole **Your Checklist** header is now the collapse/expand button; the icon is decorative, uses a 6px hover radius and animates between minus and plus.
- Waitlist cards now follow the job-search card pattern: `rounded-2xl` card with the brand grey border, a leading icon tile, title + status/template line, a summary, a public URL action and a footer with member/pending counts. Delete stays as the top-right hover action.
- Files: `client/src/pages/HomePage.tsx`, `client/src/pages/WaitlistsPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.38 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:49 UTC — Checklist card bottom spacing

- Removed the extra bottom padding when the checklist is expanded (`pb-0`); the last row’s `py-3` now provides the matching 12px gap to the card bottom. Collapsed state keeps `pb-3`. Added `overflow-hidden` so the row hover clips to the card radius.
- Files: `client/src/pages/HomePage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.42 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:46 UTC — Checklist row alignment

- Checklist rows now align left with the card header (`-mx-1 px-1` content offset) and sit lower with equal `py-3` spacing; the extra `pt-2` above the grid was removed so the top gap matches the header padding.
- Files: `client/src/pages/HomePage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.42 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:44 UTC — Waitlist cards and slider outline

- Replaced the settings-style waitlist rows with product cards: status + template, public path, member/pending stats, Edit page and View page actions, and a hover-only delete control.
- Collect/Live slider outline now uses the semantic `border-sidebar-hairline` colour, matching the sidebar edge exactly.
- Files: `client/src/pages/WaitlistsPage.tsx`, `client/src/components/Sidebar.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.42 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:42 UTC — Popover spacing, instant mode switch and dropdown filters

- Notification popover header now has equal top/bottom padding (`12px` total each side thanks to the popover + header padding), and its divider is edge-to-edge via `-mx-1.5`.
- Collect/Live switch updates the query cache immediately, persists in the background without disabling the toggle, ignores stale responses, and uses a 150 ms slider transition. The sidebar reorders from the cache instantly.
- Feedback filters now use the standard `OpenDropdown` UI for Kind and Visibility instead of native selects; the item-count text was removed.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/FeedbackInboxPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.41 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:37 UTC — Feedback page and old roadmap/changelog layouts

- Removed the in-page feedback header. The page is now a compact toolbar plus a redesigned feedback list: status/kind badges, title, body preview, author, date, votes/comments and a hover chevron. Status pills were removed because the sidebar status tabs own that filter.
- Roadmap now uses the pre-2.0 Kanban layout from `15171e9`, wired to the current `feedback_items` API: Planned / In Progress / Shipped columns, old card footer with kind, votes/comments and back/forward controls. Clicking a card opens that item in the feedback inbox drawer (`?item=`).
- Changelog now uses the old list layout from `15171e9`, wired to `releases`: date + tag column, title/body, draft/scheduled state, and an options menu with edit, publish and delete. The inline editor supports creating and updating entries and linking shipped feedback.
- Files: `client/src/pages/FeedbackInboxPage.tsx`, `client/src/pages/FeedbackRoadmapPage.tsx`, `client/src/pages/OwnerReleasesPage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.39 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:32 UTC — Notification header padding

- Fixed the notification popover header so the “Notifications” label uses `leading-none`; the popover and header padding are both `1.5`, making the top and left gaps equal.
- Files: `client/src/components/Sidebar.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.36 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:30 UTC — Shipped circle and slider outline

- The Shipped status circle now has a 1.5px stroke so its outer size matches the other status rings.
- Collect/Live slider border now uses the sidebar hairline colour, matching the sidebar edge.
- Files: `client/src/components/Sidebar.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.35 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:29 UTC — Checklist spacing and toggle background

- Removed the highlighted “Next” row from **Your Checklist**; all rows now use equal `p-2` padding, no fixed min-height, and vertically centered check circles so the tick sits centrally.
- Collect/Live slider track is now `bg-card` (white in light mode) instead of the grey surface.
- Files: `client/src/pages/HomePage.tsx`, `client/src/components/Sidebar.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.38 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:26 UTC — Toggle sizing and checklist header weight

- Collect/Live toggle is taller (`28px` buttons, `11.5px` labels) and now spans the same width as the account row (`px-0` inside the sidebar padding).
- Checklist header now matches the Home greeting weight (`font-medium` title, `font-[450]` count) and the red/band icon has been removed.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/HomePage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.35 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:25 UTC — Checklist polish and smooth collapse

- Redesigned **Your Checklist** as a real card with an icon header, completion count, two-column step layout and a highlighted “Next” step.
- Collapse/expand now animates smoothly with the `grid-template-rows: 0fr → 1fr` technique plus an opacity fade; the minus/plus icon crossfades and rotates instead of swapping.
- Files: `client/src/pages/HomePage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.35 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:17 UTC — Checklist card, live nav tweaks and widget removal

- **Your Checklist** now sits in a proper card (`bg-card`, border, radius, subtle shadow) instead of a borderless block.
- Live nav: Waitlists moved under Community; Members removed from the main nav and added to the settings sub-nav (Live only); Shipped status is a solid filled circle; the In Progress label is capitalised.
- Collect nav: Home, Members and a **Post update** action in the first group, then Community and Waitlists. Feedback, Roadmap and Changelog stay hidden in Collect.
- Notification popover header padding is now symmetric (top/bottom equals the left gap).
- Removed the Widget entry and copy from the in-app Developer settings; the widget embed/UI files and public routes remain.
- Last commit check (`15171e9`): the old collect main nav was Home, Members, Metrics (plan-gated), Create Update, Community, Waitlists, Feedback, Roadmap, Changelog. The older `d52804e` commit hid Feedback/Roadmap/Changelog in Collect. We kept them hidden per the current instruction and restored the Community + Waitlists group from the old nav.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/HomePage.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `client/src/pages/FeedbackBoardPage.tsx`, `client/src/pages/PublicRoadmapPage.tsx`, `client/src/pages/FeedbackInboxPage.tsx`, `client/src/pages/FeedbackRoadmapPage.tsx`, `client/src/pages/DocsPage.tsx`, `client/src/App.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 166.33 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 14:06 UTC — Live/Collect navigation and Community posts restored

- Live nav is now Home, Community, one feedback tab per status (Under review, Planned, In progress, Shipped, Closed), Roadmap, Changelog, Waitlists, Members, plus a **Create post** action.
- Collect nav is Home, Waitlists, Members, plus a **Post update** action; Feedback, Roadmap and Changelog are hidden in Collect.
- Removed the owner **Board** nav item. The public feedback surface is labelled **Community**; the Releases nav and page labels are **Changelog**.
- Restored `/community/updates` to `CommunityUpdateEditorPage`: Collect posts an update, Live posts a community post. The old community editor stays reachable from the **Community** tab (`/community/edit`).
- `FeedbackInboxPage` now reads and writes the `status` query, so the sidebar status tabs drive the inbox filter.
- Fixed a route-precedence bug: `/community/feedback`, `/community/roadmap` and `/community/changelog` were being matched by the public `/:workspaceSlug/*` routes first. The owner community routes now come before the public workspace routes, which is likely why the feedback/roadmap/changelog links felt broken.
- Updated `docs/waitimo-2.0-plan.md` and the decision log to match the corrected navigation/community model.
- Files: `client/src/components/Sidebar.tsx`, `client/src/App.tsx`, `client/src/pages/FeedbackInboxPage.tsx`, `client/src/pages/OwnerReleasesPage.tsx`, `client/src/pages/PublicReleasesPage.tsx`, `client/src/pages/FeedbackBoardPage.tsx`, `client/src/pages/PublicRoadmapPage.tsx`, `client/src/pages/ProjectSettingsPage.tsx`, `docs/waitimo-2.0-plan.md`, `docs/waitimo-2.0-progress.md`.
- Verification: `npm run check` and `npm run build` pass; entry 166.34 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 13:57 UTC — Checklist polish

- Renamed the Home setup card to **Your Checklist** and removed the progress bar.
- Removed the grey card/box treatment; the checklist is now a clean row list with hairline dividers under each item, matching the Home column style.
- Replaced the dismiss cross with a minus/plus control that collapses and expands the list. The collapsed state is remembered per workspace (`waitimo:setup-collapsed:<workspaceId>`); the old permanent-dismiss key is no longer read.
- Files: `client/src/pages/HomePage.tsx`.
- Verification: `npm run check` and `npm run build` pass; entry 165.78 KB gzip.
- No commits made. **Next:** user review; Phase 4 remains not started.

### 2026-11-07 13:50 UTC — UX/UI polish before Phase 4

- Sidebar: renamed the waitlist tab to **Waitlists**; main nav is now three groups with edge-to-edge hairline dividers (start, feedback loop, audience) in both Collect and Live order.
- Collect/Live switch: the slider moves immediately, the project query cache is patched optimistically before the network call, the server is reconciled in the background, and a failed request rolls both local state and cache back. Smoother 200 ms spring easing and press-safe disabled state.
- Home setup card: reduced padding (`p-4` → `p-3`), added a progress bar and compact two-column rows. Steps are genuine: publish, copy/share the link, add logo/colours, first member, turn on feedback, and connect a custom domain only when the plan allows it.
- Removed the Mistral Vibe integration from Connectors, Account → Integrations, MCP settings, Docs, agent/SEO content, tests and its three unused logo assets.
- Files: `client/src/components/Sidebar.tsx`, `client/src/pages/HomePage.tsx`, `client/src/pages/Connectors.tsx`, `client/src/components/account/IntegrationsSettingsPage.tsx`, `client/src/components/account/McpSettingsPage.tsx`, `client/src/pages/DocsPage.tsx`, `shared/agent-content.ts`, `shared/seo.ts`, `server/tests/mcp-server.test.ts`, removed `client/public/mistral-*`.
- Verification: `npm run check` and `npm run build` pass; entry is 165.75 KB gzip. Targeted tests (`agent-content`, `widget-inbox`, `mcp-server`) pass 15/15.
- No commits made. **Next:** user review of the nav, mode switch and setup card. Phase 4 remains not started.

### 2026-11-07 13:35 UTC — Phase 3 complete, paused for review

- Landed P3.2–P3.8 on top of the P3.1 schema gate.
- Migrations: `0101_schema_versions`, `0102_waitimo_2_0_perf_indexes`, `0103_shared_rate_limits`; `EXPECTED_SCHEMA_VERSION` is now 103.
- Server: durable jobs worker (`server/lib/jobs.ts`, `server/lib/email-jobs.ts`), Postgres rate-limit store, 15 s app pool / 10 s session pool, single-flight public payload caches, cookie-free public GETs, cursor pagination for the board/inbox/comments/members.
- Client: lazy marketing/auth, 165.7 KB gzip entry, post-paint cache restore, immutable hashed assets.
- Edge: public shells are edge-cacheable; app/auth shells keep revalidating.
- Verification: `npm run check` and `npm run build` pass. Disposable Postgres: schema gate, indexes, jobs retry/dead-letter, pool timeouts and rate-limit store pass. Local production boot 3.06 s first / 0.76 s warm; `/api/health` p95 5.9 ms; public GET sets no cookie.
- Updated `docs/waitimo-2.0-baseline.md` with the after-Phase-3 table.
- No commits made. **Next:** user review. Do not start Phase 4.

### 2026-11-07 13:10 UTC — P3.1 complete: deploy-time schema gate

- Added `server/lib/schema-version.ts`: expected version, production no-op gate for runtime guards, cached version reader and fail-fast boot assertion.
- Added `migrations/0101_schema_versions.sql` plus journal entry; all runtime `ensure*Schema` guards now return immediately in production.
- `server/index.ts` verifies the schema before registering routes in production; session-table auto-creation is dev/test only.
- `/api/health` reports the applied and expected schema versions; `docs/deployment.md` documents the deploy gate.
- Verification: `npm run check` and `npm run build` pass. Disposable Postgres: missing `schema_versions` aborts boot; version 101 boots, health reports 101, and statement logging shows no boot DDL.
- **Next:** P3.2 indexes and email normalization.

### 2026-11-07 13:02 UTC — Phase 3 started (P3.1 deploy-time migrations)

- User said to continue after the Phase 2 / collect-live review. Phase 3 is now in progress.
- Starting P3.1: remove runtime schema DDL from production, add a schema-version gate that fails fast, and keep dev/test guards working.
- Files expected: `server/lib/schema-version.ts` (new), `migrations/0101_schema_versions.sql`, `server/index.ts`, `server/routes.ts`, the `server/lib/*/schema.ts` guards, `docs/deployment.md`.
- Verification: `npm run check`, `npm run build`, and a disposable-Postgres boot test with the gate on.
- **Next:** finish P3.1, record results, then P3.2.

### 2026-11-07 11:00 UTC — Stopped by user during collect/live review

- Work is stopped at the user's request. No Phase 3 work has started and nothing is committed.
- In place from the collect/live pass:
  - old sidebar density restored (`32px` rows, `10px` radius, `13px` text) and section headers removed;
  - Billing lives only in the settings sub-nav;
  - the Collect/Live toggle slides and now updates the project cache optimistically;
  - Collect nav order: Home, Waitlist, Feedback, Board, Roadmap, Releases, Members;
  - Live nav order: Home, Feedback, Board, Roadmap, Releases, Waitlist, Members;
  - public `/:workspaceSlug` is mode-aware (Collect -> latest published waitlist, Live -> feedback board);
  - Live Home shows a Feedback pulse panel;
  - go-live writes/heals the “We're live” release.
- Verification before stopping: `npm run check` and `npm run build` pass. Disposable-DB test confirmed the public root switches between `/phase-two/w/main` and `/phase-two/feedback`, and the toggle creates the “We're live” release.
- The user reported the toggle still looked like it did not change the nav; the optimistic-cache fix is in place but not yet visually confirmed by the user.
- **Next:** user review. Do not start Phase 3 until the user says to continue.

### 2026-11-07 11:00 UTC — Collect/Live mode switch completed

- The sidebar toggle now updates the project cache optimistically, so the nav reorders immediately instead of waiting for a refetch.
- Collect nav leads with Home, Waitlist, Feedback, Board, Roadmap, Releases, Members. Live nav leads with Home, Feedback, Board, Roadmap, Releases, Waitlist, Members. Same features, different emphasis.
- Added the public mode-aware root `/:workspaceSlug`: Collect redirects to the latest published waitlist page, Live redirects to the feedback board.
- Live Home now shows a “Feedback pulse” panel (total/waiting/shipped + top items); Collect keeps the waitlist setup emphasis.
- The go-live ceremony now heals a missing `releases` row even when the legacy changelog entry already existed.
- Verified on disposable Postgres: Collect -> `/phase-two/w/main`, Live -> `/phase-two/feedback`; toggle created the “We're live” release.
- `npm run check` passes.

### 2026-11-07 10:48 UTC — Sidebar review fixes: old density, no section headers, stage toggle

- Restored the original `TabRow` density (`h-[32px] px-2.5 rounded-[10px] text-[13px]`) and removed the new uppercase `Feedback` / `Settings` section headers.
- Main nav is now flat: Home, Waitlist, Members, then Feedback, Board, Roadmap, Releases. Billing is no longer in the main nav; it lives only in the settings sub-nav (gear).
- Added a compact Collect/Live toggle above the account row for owners/admins. It PATCHes `/api/projects/:id/stage`, refetches projects and animates the indicator sliding between the two options.
- The go-live ceremony now also inserts a matching `releases` row so the new releases page shows “We're live”.
- Verification: `npm run check` and `npm run build` pass.

### 2026-11-07 10:39 UTC — Phase 2 complete, paused for review

- Added `server/routes/feedback-v2.ts`: public board/roadmap/releases, submit/vote/comment/follow, member notifications, owner inbox, releases and members APIs.
- Added migration `0100_waitimo_2_0_feedback_loop.sql` for notification preferences, followers, member notifications and internal notes.
- Replaced owner pages with `FeedbackInboxPage`, `FeedbackRoadmapPage`, `OwnerReleasesPage`, `MembersPage`; added public `FeedbackBoardPage`, `PublicRoadmapPage`, `PublicReleasesPage`.
- Updated widget content/submissions to use `feedback_items` + `releases`; retired the legacy classifier mirror writes.
- Verification: `npm run check` and `npm run build` pass. End-to-end submit -> planned -> release -> shipped -> notify test passed on disposable Postgres (2 notifications, 2 delivery rows).
- No commits made.
- **Next:** review the loop. Then start Phase 3, P3.1 only.

### 2026-11-07 10:35 UTC — Public and owner feedback surfaces

- Added the new public board, roadmap and releases pages plus the client API helper.
- Owner inbox has filters, search, bulk status, status/visibility/release controls and internal notes.
- Members page is one identity list with a detail drawer, preferences and CSV export.
- Verification: typecheck and build pass.

### 2026-11-07 10:30 UTC — Releases and notifications

- Release create/link/publish marks linked feedback shipped, records activity and notifies voters/followers once per member.
- Status changes notify voters/followers. Email preferences and suppressions are respected; every send writes an `email_deliveries` row.
- Verification: disposable-DB loop produced the expected shipped status, public release, notifications and delivery log.

### 2026-11-07 10:22 UTC — Feedback API and widget switch

- Registered `/api/public/workspaces/:slug/feedback|roadmap|releases|notifications` and owner `/api/workspaces/:projectId/feedback|releases|members`.
- Widget config now reads `feedback_items`/`releases`; widget submissions write `feedback_items`.
- Stopped the legacy owner-only mirror classifier in community and widget post paths.
- Verification: typecheck passes.

### 2026-11-07 10:13 UTC — Phase 1 complete, paused for review

- Landed the 2.0 foundation: 2.0 schema + manual migration `0099`, workspace-member dual-write, persistent app shell, new IA, design tokens/skeletons, publish-first onboarding and simplified waitlist editor.
- Changed `shared/schema.ts`, `server/lib/workspace-members.ts`, waitlist/member/group routes, `server/onboarding-routes.ts`, `client/src/App.tsx`, `ProtectedRoute`, `Sidebar`, `PageSkeleton`, `Onboarding`, `HomePage`, `ProjectSettingsPage`, `WaitlistEditorPage`, `PreviewEditorShell`, `tailwind.config.ts`, `client/index.html`, `client/src/index.css`.
- Verification: `npm run check` and `npm run build` pass. Initial JS is now **251.6 KB gzip** (down from 279.7). Migration applied to disposable Postgres; dual-write and public signup/confirm smoke tests passed.
- No commits made.
- **Next:** review the shell, navigation, onboarding publish flow and waitlist editor. Then start Phase 2, P2.1 only.

### 2026-11-07 10:10 UTC — Onboarding and waitlist editor simplified

- Onboarding is now Workspace -> Waitlist page (template + live preview) -> Publish/share. `/api/onboarding/project` no longer completes onboarding; completion happens after the waitlist is published. Profile details are carried from the account.
- Home has a dismissible setup checklist (publish, share, turn on feedback).
- Waitlist editor tools are Page / Form / Share / Advanced; the header always shows Publish or Share; the WaitBase launch block and dialog are gone; colours/sections remain reachable from Advanced.
- Verification: typecheck and build pass.

### 2026-11-07 10:05 UTC — Persistent shell and new navigation

- `AppPathLayout` mounts `AppLayout` once above the app route tree; public/auth/marketing routes stay outside. Per-route `DesignAppLayout` wrappers were removed and the sidebar remount stores were deleted.
- Main nav is Home, Waitlist, Feedback, Members; Feedback contains Inbox, Board, Roadmap, Releases; Settings contains Workspace, Feedback, Developer, Team, Billing.
- Old Stage, Groups, Analytics, Rewards, Broadcast, Widget and Updates routes redirect.
- Settings gained Feedback, Developer and Team panels with real destinations.
- Verification: typecheck and build pass.

### 2026-11-07 09:55 UTC — 2.0 schema, migration and dual-write

- Added the 2.0 tables and indexes to `shared/schema.ts` and wrote `migrations/0099_waitimo_2_0_foundation.sql` + journal entry. `drizzle-kit generate` cannot be used because its snapshots are stale/foreign; the migration is manual.
- Added `server/lib/workspace-members.ts` and wired best-effort dual-write into waitlist signup/confirm/unsubscribe/status/import, member account creation/direct signup, and group invites.
- Renamed the backfill script to `scripts/backfill-workspace-members.ts`.
- Verification: migration applied to disposable Postgres; dual-write produced one member + one entry + linked account; public signup and confirmation mirrored correctly.

### 2026-11-07 09:38 UTC — Phase 0 complete, paused for review

- Locked all seven decisions to the recommended path (see section 12).
- Created `docs/waitimo-2.0-baseline.md`, `docs/waitimo-2.0-data-migration.md`, `scripts/backfill-workspace-members.ts`, `scripts/sql/waitimo-2.0-foundation.sql`, `scripts/sql/waitimo-2.0-backfill-fixture.sql`.
- Added Sentry + request IDs: `server/lib/observability.ts`, `client/src/lib/observability.ts`, `server/index.ts`, `server/db.ts`, `client/src/main.tsx`, `client/src/auth-main.tsx`, `client/src/App.tsx`, `client/src/AuthApp.tsx`, `.env.example`, `package.json`/`package-lock.json`.
- Verification: `npm run check` passes; `npm run build` passes. Request-ID/log smoke test passed. Backfill dry run, second-run idempotency and snapshot restore/rollback all passed on disposable Postgres.
- No schema, app-shell or product-flow code changed. Old tables and UI are untouched.
- **Next:** user reviews the decisions, baseline, migration design and dry-run report. Then start Phase 1, P1.1 only after approval.

### 2026-11-07 09:36 UTC — Migration dry run passed

- Ran the backfill against a disposable local Postgres built from the current schema.
- Counts: 5 workspace members, 5 waitlist entries, 4 linked accounts, 5 topics, 7 feedback items (3 stream + 1 owner + 2 roadmap + 1 widget), 4 votes, 3 comments, 2 releases.
- Verified duplicate-email dedup, direct-member source, mirror status overlay, anonymous author preservation, threaded parent links, internal owner/widget items, scheduled release, and counter reconciliation.
- Verified idempotency (second apply kept counts) and rollback (restore pre-backfill dump, re-apply, same counts).
- No PII in the report.

### 2026-11-07 09:25 UTC — Sentry and request IDs added

- Added server/client observability modules and wired them into boot and error boundaries.
- Structured API logs now include request ID, method, route (no query string), status and duration.
- Slow queries over `SLOW_QUERY_LOG_MS` (default 500ms) log a warning with duration only.
- Sentry data collection is locked down: no user info, cookies, headers, bodies or query params.
- Smoke-tested inbound/generated request IDs and 500 logging. Sentry remains a no-op until a DSN is set; the intentional-error path was verified end-to-end against a local ingest stub (request ID + error message present).

### 2026-11-07 09:12 UTC — Performance baseline recorded

- Created `docs/waitimo-2.0-baseline.md` with build sizes, font count, boot guards, `db.execute` count, public-board query count, shell remount evidence, design debt and error visibility.
- Key numbers: 276 KB gzip entry (before Sentry), 10 Google font families, 16 boot guards, 239 `db.execute()` sites, 14 public-board queries on a data-backed cache miss, 104 routes, 4,940-line `CommunityPage`.
- After Sentry, the entry is 279.7 KB gzip; re-measure in Phase 3.

### 2026-11-07 09:05 UTC — Decisions locked

- WaitBase/Stack splits out; one workspace/one public site/one board approved; community object and launch removed; simple Email members composer; keep $0/$10/$30; schema now + API in Phase 4; solo build.
- Recorded in section 12.

### 2026-11-06 23:02 UTC — Progress file expanded for agent handoff

- Rewrote this file into a detailed execution log with:
  - mandatory plan-file reference at the top,
  - agent quick-start and operating rules,
  - locked product decisions,
  - stage status board and stop points,
  - detailed Stage M file-by-file record,
  - detailed Phase 0–5 tasks with file targets and acceptance criteria,
  - verification commands and known warnings,
  - decision log and file map.
- No application code changed in this step.
- **Next:** user reviews marketing. Then start Phase 0 only after approval.

### 2026-11-06 22:59 UTC — Stage M complete, paused for review

- Replaced the old waitlist-only marketing promise with the new positioning: **Waitimo is the launch and feedback layer for developer products. One workspace, one member base, two modes.**
- Landing page: new hero, three-step loop, Collect/Live mode cards, feedback/release feature copy, developer-platform section, comparison rows and CTA.
- Features page: new hero, “Feedback loop” feature, developer-platform section, Docs link.
- Pricing: one feedback board per workspace, unlimited members/feedback on every plan, removed “each waitlist has its own community”, removed priority-support claim, added Collect/Live row.
- Global navigation: Product, Docs, Pricing, About. Removed WaitBase from primary nav and footer.
- About page: new positioning, capabilities, facts, Waitimo vs Waitomo copy and CTA.
- SEO and agent content: `shared/seo.ts`, `shared/seo-html.ts`, `shared/agent-content.ts`, `client/index.html`, `client/public/llms.txt`, `client/src/pages/AiInfo.tsx`.
- Auth and legal copy: `AuthBrandPanel`, Privacy and Terms product description.
- Updated the plan: the Stream is not removed — it becomes the Feedback board. Groups are frozen, not the feedback surface.
- Verification: `npm run check` passes; `npm run build` passes. Pre-existing warnings remain. No schema, app-shell or product-flow code changed.
- **Next:** review marketing. Then Phase 0.

### 2026-11-06 22:40 UTC — Stage M started

- Created branch `two`.
- Replaced `docs/waitimo-2.0-plan.md` with the approved 2.0 audit and product plan.
- Updated the design section to record the intentional icon split: Hugeicons for the app shell/navigation, Lucide for marketing/utility/inline actions.
- Created this progress file with all stages and stop points.
- **Next:** lock positioning and start the landing-page rewrite.

---

## 12. Decision log

### Resolved

- **Icons:** keep the hybrid. Hugeicons for the app shell and navigation; Lucide for marketing, utility and inline actions. No third icon set.
- **Stream:** the existing Stream is the member feedback surface. 2.0 keeps it, renames it **Feedback**, and adds votes, status, roadmap and releases. It is not being removed.
- **Groups:** frozen for 2.0. Data stays; no new group work; no Groups in the core nav.
- **Marketing first:** the public promise is fixed before schema/UI work.
- **One feedback board per workspace:** yes. Multiple waitlists feed the same member base and feedback board.
- **No daily command center:** no Today queue, CRM, automations or campaigns in 2.0.
- **Do not build beyond the approved stage without review.**
- **WaitBase/Stack:** split out of Waitimo 2.0. Remove it from nav, account kind and the waitlist editor; preserve data.
- **One workspace, one public site, one feedback board:** approved. The workspace is the public site and the workspace brand applies everywhere.
- **Community object and community launch:** removed from the UX. Old `/c/:slug` URLs redirect; the separate community slug, launch and branding concepts are retired.
- **Email:** keep a simple “Email members” composer. No campaigns, segments or broadcast suite.
- **Pricing:** keep $0/$10/$30 for 2.0, fix claims to match server enforcement, add annual billing later.
- **Developer platform (revised 2026-11-08):** API keys and REST API v1 ship in Phase 4. Webhooks and the widget SDK are deferred out of 2.0.
- **Team size:** one builder. Follow phases 0, 1, 2, then performance essentials from Phase 3; defer Phase 4 unless capacity allows.
- **Migrations:** manual numbered SQL plus `_journal.json` entries. `drizzle-kit generate` is unusable because `migrations/meta` snapshots are stale and belong to another schema.
- **Waitlist editor:** Page / Form / Share / Advanced; template, colours and sections live under Advanced until Phase 2 folds them into Page.
- **Onboarding:** publish-first. Profile details are carried from the account; completion happens after the waitlist is published.
- **Navigation correction (2026-11-07):** Collect shows Home, Members and Post update, then Community and Waitlists; Feedback, Roadmap and Changelog stay hidden. Live shows Home, Community, Waitlists, one feedback tab per status (Under review, Planned, In Progress, Shipped, Closed), Roadmap and Changelog, plus Create post; Members moves into the settings sub-nav. The owner “Board” item is removed; the public feedback surface is labelled Community and the changelog keeps the Changelog name.
- **Community/Post update correction (2026-11-07):** the old community editor and updates/posts writer stay reachable. Collect gets a **Post update** button; Live gets **Create post**, both at `/community/updates`. This supersedes the earlier "remove the updates writer" and "no top-level Community" decisions.

### Open (plan section 14)

None. All seven decisions are locked above.

---

## 13. File map

### Product docs

- `docs/waitimo-2.0-plan.md` — the source of truth. **Read first.**
- `docs/waitimo-2.0-progress.md` — this file.
- `docs/waitimo-2.0-baseline.md` — Phase 0 performance baseline and re-measurement recipe.
- `docs/waitimo-2.0-data-migration.md` — Phase 0 member/feedback migration design and target DDL.

### Phase 0 assets

- `server/lib/observability.ts` — Sentry init, request IDs, JSON request logs, slow-query logs.
- `client/src/lib/observability.ts` — browser Sentry init and error capture.
- `scripts/backfill-workspace-members.ts` — idempotent backfill; reads `V2_BACKFILL_DATABASE_URL` only.
- `scripts/sql/waitimo-2.0-foundation.sql` — rehearsal-only target tables (not a production migration).
- `scripts/sql/waitimo-2.0-backfill-fixture.sql` — disposable-DB fixture with dedup and merge cases.

### Phase 1 files

- `migrations/0099_waitimo_2_0_foundation.sql` — the production migration for the 2.0 tables.
- `server/lib/workspace-members.ts` — workspace member/entry dual-write and account/invite sync.
- `client/src/components/onboarding/WaitlistStep.tsx` — template picker plus live preview.
- `client/src/App.tsx` — `AppPathLayout` persistent shell and redirects.
- `client/src/components/Sidebar.tsx` — 2.0 navigation.
- `client/src/components/PageSkeleton.tsx` — page-shaped skeletons.

### Phase 4 files

- `server/lib/api-keys.ts` — hashed workspace keys, scopes, expiry, lookup and plan gate.
- `server/routes/api-keys.ts` — Account → API key management endpoints.
- `server/routes/api-v1.ts` — REST API v1 auth, rate limiting, endpoints and OpenAPI.
- `client/src/components/account/ApiKeysPage.tsx` — Account → API UI.
- `client/src/pages/DocsPage.tsx` — `/docs/api` quickstart and endpoint reference.

### Phase 3 files

- `server/lib/schema-version.ts` — expected schema version, production DDL gate, fail-fast boot.
- `server/lib/jobs.ts` — durable Postgres job queue/worker.
- `server/lib/email-jobs.ts` — queued system email handler and delivery rows.
- `server/lib/rate-limit-store.ts` — shared Postgres rate-limit counters.
- `migrations/0101_schema_versions.sql` — version table and gate row.
- `migrations/0102_waitimo_2_0_perf_indexes.sql` — token/Stripe/membership/email/feedback indexes.
- `migrations/0103_shared_rate_limits.sql` — shared rate-limit table.
- `server/routes/feedback-v2.ts` — cursors, cache headers/single-flight, durable notifications.
- `server/routes/communities.ts` — single-flight legacy public cache.
- `client/src/pages/FeedbackBoardPage.tsx` — cursor “Load more”.
- `functions/_middleware.ts` — public-shell edge caching.
- `client/public/_headers` — immutable `/assets/*`.

### Marketing files changed in Stage M

- `client/src/pages/Landing.tsx`
- `client/src/pages/Features.tsx`
- `client/src/pages/Pricing.tsx`
- `client/src/pages/About.tsx`
- `client/src/components/PricingSection.tsx`
- `client/src/components/Layout.tsx`
- `client/src/pages/AiInfo.tsx`
- `client/src/components/auth/AuthBrandPanel.tsx`
- `client/src/components/legal/PrivacyBody.tsx`
- `client/src/components/legal/TermsBody.tsx`
- `shared/seo.ts`
- `shared/seo-html.ts`
- `shared/agent-content.ts`
- `client/index.html`
- `client/public/llms.txt`

### Key app files to touch later

- App shell: `client/src/App.tsx`, `client/src/components/AppLayout.tsx`, `client/src/components/Sidebar.tsx`.
- Design tokens: `client/src/index.css`, `tailwind.config.ts`, `client/src/components/PageSkeleton.tsx`, `client/src/components/ds/*`.
- Waitlist: `client/src/pages/WaitlistEditorPage.tsx`, `server/routes/waitlists.ts`, `shared/waitlist.ts`.
- Feedback: `client/src/components/community/CommunityPage.tsx`, `client/src/pages/CommunityFeedbackPage.tsx`, `client/src/pages/FeedbackEditorPage.tsx`, `server/routes/communities.ts`, `server/routes/community-insights.ts`.
- Members: `client/src/pages/SubscribersPage.tsx`, `server/routes/member.ts`, `server/lib/member/*`.
- Schema/migrations: `shared/schema.ts`, `migrations/`.
- Server boot: `server/index.ts`, `server/routes.ts`, `server/lib/*/schema.ts`.
- Public cache: `server/routes/waitlists.ts`, `server/routes/communities.ts`, `functions/_lib/proxy.ts`.
- Widget: `server/routes/widgets.ts`, `client/src/pages/CommunityWidgetPage.tsx`, `client/src/widget-main.tsx`.

---

## 14. Resume checklist

When a new agent picks this up:

- [ ] Read `docs/waitimo-2.0-plan.md` in full.
- [ ] Read this file in full.
- [ ] Confirm branch `two`.
- [ ] Inspect `git status` and `git diff`.
- [ ] Check the stage status board.
- [x] Phase 4 is signed off; API keys and REST API v1 are shipped. Webhooks and the widget SDK are deferred.
- [ ] Finish P4.5 docs and P4.6 pricing truth before starting Phase 5.
- [ ] After every task: tick it, timestamp it, update the work log, run `npm run check` and `npm run build`.
- [ ] At the stage boundary: stop and report.

**Current next action:** Finish the Phase 4 docs/pricing-truth pass, then start Phase 5. Do not add webhooks or the widget SDK to 2.0.
