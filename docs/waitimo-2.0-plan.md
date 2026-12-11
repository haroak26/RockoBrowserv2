# Waitimo 2.0 — Audit and Product Plan

> **Status:** Phases 0–3 shipped. Phase 4 signed off and in progress: API keys and REST API v1 are the 2.0 developer scope. Webhooks and the widget SDK are deferred. Phase 5 not started.
> **Last revised:** 2026-11-08
> **Scope:** Product model, UX, design, data model, performance, reliability, developer platform, packaging, execution
> **Rule:** Phases 4–5 must preserve the shipped 2.0 UI and naming. Do not reintroduce removed shells, card-heavy settings or release terminology.

---

## 1. Diagnosis

> Historical audit from before the 2.0 build. Kept for context; do not treat these findings as current implementation notes.

The old plan solved the wrong problem. Waitimo does not need a daily command center, CRM, automations, segments, or a growth suite. It needs **one coherent product**: a best-in-class waitlist that becomes a best-in-class feedback loop.

The waitlist is already strong. The feedback layer is half-built. The app shell is carrying four products. Users churn because the waitlist is a one-time job and the ongoing value — feedback → status → changelog → notify — never closes.

This is not a feature-count problem. It is a **focus, product-model, and execution problem**.

---

## 2. What the audit found

> Historical audit from before the 2.0 build. The shipped UI and Phase 3 work supersede these numbers.

### What is genuinely strong

- The waitlist loop is real: signup → double opt-in/OTP → confirm → referral position → membership → unsubscribe. DB-backed and tested.
- Real assets: referrals, leaderboard, rewards, custom domains, widget, member auth, groups, MCP, security work, 228 tests.
- The public waitlist page is the best surface in the product.

### The structural problems

| # | Problem | Evidence |
|---|---|---|
| 1 | **Four products in one shell**: Waitlist, Community, Feedback, WaitBase | 99 routes, 8 full-page editors, 4 sidebar modes, 5 page shells, 4 theme systems |
| 2 | **Identity is fragmented**: waitlist subscriber, member account, direct member, group member, team user | `shared/schema.ts:838-876`, `:945-986`; joins by `lower(email)` |
| 3 | **Feedback is split-brain**: `community_posts` is public, `community_feedback_items` is owner-only; status never reaches the public post | `communities.ts:394-412`; `community-insights.ts:667-707` |
| 4 | **Roadmap and changelog do not connect to feedback** | No cross-FKs; no shipped→notify path; no email call in `community-insights.ts` |
| 5 | **Public engagement is fake**: changelog/roadmap likes are React state; comments are demo-only | `CommunityPage.tsx:3649-3670`, `:4729-4805` |
| 6 | **Too many launch concepts**: Collect/Live, community launch, waitlist publish, Go Live, WaitBase launch | `StagePage.tsx:304-325`; `waitlists.ts:3198-3362` |
| 7 | **Speed is death by fixed costs**: 16 boot guards / 218 `db.execute` calls; public community miss runs 13–14 queries; shell remounts every route; initial JS 274KB gzip; 9 font families; 4,940-line `CommunityPage.tsx` | `routes.ts:231-320`; `index.ts:305-333`; `App.tsx:444-473`; `Sidebar.tsx:47-60` |
| 8 | **Design is not a system**: 1,936 arbitrary font sizes, 385 arbitrary radii, every skeleton is a spinner | `index.css`; `review/bits.tsx:145`; `PageSkeleton.tsx:64-78` |
| 9 | **Pricing lies**: “each waitlist has its own community”, Free “public feedback board”, Enterprise falls back to Free | `shared/schema.ts:659`; `PricingSection.tsx:33-55`; `remaining.ts:177-181` |

**The retention problem is not “no daily job.” It is “the loop never closes.”**

---

## 3. The 2.0 thesis

> **Waitimo is the launch and feedback layer for developer products.**
> One workspace, one member base, two modes. The waitlist gets them in. The feedback board keeps them.

Not a UserJot clone with a waitlist bolted on. The differentiator is that **the people who join your waitlist become the people who tell you what to build — and get told when you ship it.**

### Product principles

1. **One workspace = one product = one member base.**
2. **Two modes, one product.** Collect and Live are lenses, not separate apps or gates.
3. **One feedback object.** Status is truth; roadmap is a view; changelog entries close the loop.
4. **The waitlist is the wedge, not the whole product.**
5. **Developer-first.** API keys, REST API and docs now. Webhooks and the widget SDK are deferred until the API is in production.
6. **Fast by default.** Budgets, not vibes.
7. **Remove before adding.**
8. **Honest packaging.**

---

## 4. The new product model

```text
Workspace
├── Members (one identity per email)
├── Waitlists (1..n) ──> members
├── Feedback (one board)
│   ├── Inbox
│   ├── Board
│   ├── Roadmap (status view)
│   └── Changelog (entries -> notify)
└── Settings
```

### Two modes, one product

| Mode | Public front door | Feedback access | Home emphasis |
|---|---|---|---|
| **Collect** | Waitlist | Members-only by default | Waitlist growth + recent feedback |
| **Live** | Feedback | Public or members-only | Feedback + changelog + waitlist still growing |

The mode switch:

- lives in the sidebar top bar,
- changes the public default page and dashboard order,
- does **not** migrate data,
- does **not** gate features,
- does **not** “launch” anything,
- keeps waitlists collecting in both modes.

This is the key idea: a workspace can be **both**, seamlessly.

### One workspace, one public site

A workspace has **one public site**:

```text
/{workspace}                  -> public workspace home / mode default
/{workspace}/w/{slug}         -> waitlist page
/{workspace}/feedback         -> public/members-only community (feedback board)
/{workspace}/roadmap          -> status view
/{workspace}/changelog        -> Changelog
```

Custom domains map to the workspace site. Old `/{workspace}/c/:slug` and unscoped `/w/:slug` / `/c/:slug` URLs redirect. The workspace brand applies everywhere.

The existing **Stream** is not removed. It becomes the member feedback surface and is labelled **Community** in the app. The separate owner-only feedback mirror and Groups are what disappear from the 2.0 core. The live Community tab keeps the existing community editor and updates/posts writer.

### New in-app navigation

The shipped 2.0 navigation is the source of truth. Do not reintroduce the old modes or settings cards in later phases.

**Collect:** Home, Members, Waitlists; then Access, Broadcast and Rewards; **Create update** in the header.

**Live:** Home, Community, Waitlists; then one feedback tab per status (Under review, Planned, In Progress, Shipped, Closed); Roadmap and Changelog; **Create post** in the header.

**Workspace settings:** Brand, Domain, Billing, Usage; Access; Dev, Team; Share, Danger Zone. In Live, the People group adds Members, Broadcast and Access, and those pages keep the settings sidebar active.

**Account:** Profile, Sessions, Security; MCP, API, Connectors; Data, Audit; Sign out, Danger Zone.

- Feedback status tabs, Roadmap and Changelog stay hidden in Collect.
- Stage stays as a lens in the sidebar. It changes emphasis and navigation, never data or access.
- No top-level Groups, Analytics or Widget owner page. Rewards and Broadcast remain product surfaces.
- Settings use the cardless section/row system. New work must not add card shells back.

---

## 5. Feature decisions

### Keep

- Waitlist pages, templates, double opt-in/OTP, referral position, leaderboard.
- Custom domains, member auth, widget, MCP.
- Feedback board, roadmap, changelog — but rebuilt as one loop.
- Team roles (basic).

### Merge

| From | Into | Why |
|---|---|---|
| Feedback + Roadmap + Changelog | **Feedback** area | One object, three views |
| Updates writer | **Community → Post update / Create post** | Keep the simple composer for updates and posts |
| Broadcast | **Live → People → Broadcast** | One simple composer, no campaign suite |
| Analytics page | **Home + Waitlist** | Metrics where they matter |
| Widget inbox | **Feedback Inbox** | One triage queue |
| Community membership | **Members** | One identity |
| Stream | **Community** | The Stream is the member surface. Keep the posts and comments; add the structured feedback inbox, status tabs, roadmap and changelog alongside it. |
| Groups | **Freeze for 2.0** | Access cohorts and private streams are not part of the core feedback loop. |

### Remove

- The separate community slug, community launch and community branding.
- Collect/Live gating. Keep the stage toggle as a lens.
- Announcements (dead table).
- Separate feedback mirror (`community_feedback_items`).
- Separate roadmap items (`community_roadmap_items`) — roadmap becomes a status view.
- Top-level Broadcast. It now lives in Live → People.
- WaitBase from Waitimo nav, account kind, and waitlist editor.
- Dead plan fields, `usage` table, demo/mock data in production.
- Duplicate account overview and duplicate sign-out.
- Card-heavy settings shells. The shipped cardless sections are the default.

### Add

- Workspace-level member identity.
- One feedback object with persisted status, votes, comments.
- Changelog entry → shipped feedback → notify voters/members.
- Public feedback status.
- Setup checklist and publish-first onboarding.
- API keys, REST API and API docs. Webhooks and the widget SDK are deferred.
- Email delivery log and suppression.
- Persistent app shell and one design system.
- Cardless settings, waitlist cards, Connectors cards and detail pages.
- Smart green brand (`#2E933C`) with a lifted dark-mode variant.
- The `/2.0` launch page and landing eyebrow link.
- Real performance budgets, Sentry, request IDs, durable jobs.

### Defer

- Arc Triage beyond simple assist.
- Duplicate merge.
- Automations, segments, campaigns.
- Advanced analytics.
- SSO/SAML.
- Native apps, PWA push, live chat.
- Groups and private streams. The existing Stream is not deferred; it becomes the Feedback board.

---

## 6. UX and design 2.0

### One shell

Hoist `AppLayout` above the router. The sidebar must never remount on navigation. One section-header system: settings use cardless section headers, detail pages use one header, and marketing pages use their own masthead. One button, one input, one skeleton system.

### One design system

- One variable font (Inter or Geist), one accent (`#2E933C`, lifted in dark mode), proper dark mode.
- Keep the existing icon split intentionally: **Hugeicons** for the app shell and navigation where its detailed glyphs fit, and **Lucide** for marketing, utility and inline actions where its lighter stroke reads better. Two deliberate sets, not a third.
- Type scale: keep the shipped compact range (10.5–15px) and 20/24/32 display titles; do not add new one-off sizes.
- 4px spacing scale; radii 6/10/14/16.
- Motion 120–180ms, no gratuitous animation.
- Real page-shaped skeletons, not spinners.
- 44px mobile targets.

### Page specs

**Home:** calm workspace pulse, not a daily queue.

- Collect: waitlist signups, confirm rate, recent members, feedback summary.
- Live: new feedback, top voted, recent changelog entry, waitlist still growing.
- Collapsible setup checklist: brand-filled header when collapsed, cardless outline only when expanded.

**Waitlist:**

- Waitlist cards with avatar, status tag, public link, globe/delete actions and a separate Closed section.
- Editor tabs: **Page**, **Form**, **Publish**, **Template**. The public URL is read-only and the header has no duplicate publish action.
- Live preview. No WaitBase block.

**Feedback / Community:**

- **Community:** opens the existing community editor and feed; members see the public feedback surface labelled Community.
- **Status tabs:** Under review, Planned, In progress, Shipped, Closed filter the inbox.
- **Inbox:** list/table, filters, search, bulk status, reply.
- **Roadmap:** columns by status; drag to move.
- **Changelog:** write once, link shipped feedback, publish → notify. The UI name is Changelog; `releases` remains an internal table name until migration.
- **Post update / Create post:** the existing composer writes a pre-launch update in Collect and a community post in Live.
- Detail is one page/drawer. No separate feedback editor.

**Members:**

- One list: member, source, waitlist status, first seen, with responsive mobile rows.
- Detail: profile, waitlist entries, feedback, emails.
- Import/export. Email members through Broadcast in Live → People.

**Settings:**

- Brand, Domain, Billing, Usage; Access; Dev, Team; Share, Danger Zone.
- In Live, People adds Members, Broadcast and Access.
- Account: Profile, Sessions, Security; MCP, API, Connectors; Data, Audit; Danger Zone.

**Connectors:**

- List uses the standard account section header, then cards for ChatGPT, opencode and Command Code with Connected / Not connected tags.
- Each card opens a detail page with setup, key links and ChatGPT connection management.
- ChatGPT status comes from the OAuth connection list. opencode and Command Code use an explicit local “Mark as connected” switch until per-client tracking exists.
- ChatGPT installs from the plugin marketplace; opencode and Command Code use the personal MCP key.
- The public `/connectors` page and Account → Connectors use the same names.

### Onboarding

Three steps, first value under 5 minutes:

1. Workspace.
2. Waitlist page with template and live preview.
3. Publish and copy/share link.

Then optional: “Turn on feedback” (members-only by default). Email verification is handled inside the first step. The Home checklist is collapsible, never forced.

### Public pages

Server-render or edge-cache the public site. Strong typographic hierarchy, no app chrome. Fast LCP, real metadata, no aggressive refetch.

---

## 7. The feedback loop

The loop starts from the existing Stream: members already post feedback, feature requests, bugs and questions there. 2.0 keeps that surface, renames it **Feedback**, and adds the structured layer around it.

### One object

```text
feedback_item
- id, workspace_id
- author_member_id | author_user_id
- kind: idea | bug | question
- title, body
- status: under_review | planned | in_progress | shipped | closed
- votes_count, comments_count
- visibility: public | internal
- changelog_entry_id (when shipped; backed by `releases` until migration)
- created_at, updated_at
```

- `feedback_votes`: one per member.
- `feedback_comments`: threaded, persisted.
- `feedback_topics`: replaces “Stacks”.
- Public board shows status. No more hidden triage state.
- Roadmap = feedback items with `planned` / `in_progress`. No separate roadmap table.
- Changelog entry = the public write-up linked to shipped feedback. Publishing an entry:
  - marks linked feedback `shipped`,
  - emails/in-app notifies voters and followers,
  - appears on the public Changelog.

### Owner flow

- Inbox: new feedback, filters, bulk status, reply, internal notes.
- Promote to roadmap = change status.
- Ship = link to a changelog entry.
- Moderate: approve/hide/merge (merge later).

### Member flow

- Sign in with magic link / password / Google.
- Submit, vote, comment, follow.
- See status changes and changelog notifications.
- One profile across waitlist and feedback.

### Widget

One script, tabs Feedback / Roadmap / Changelog, identify user, submit/vote/comment, unread badge. Replace the current split widget inbox.

---

## 8. Developer platform

This is the Stripe/Mintlify/Vercel lever. The 2.0 scope was cut on 2026-11-08: ship the REST API first, and leave webhooks and the widget SDK out of 2.0 for now.

**In scope for 2.0**

- **REST API v1** with workspace-scoped, hashed, scoped, expiring API keys and an OpenAPI document.
- Endpoints: members, waitlists, feedback and Changelog entries.
- **API keys** managed in Account → API: read or read + write scope, 30/90/365-day expiry, prefix-visible, revocable, last-used tracking.
- Plan enforcement: API access is Basic and Business only, matching the pricing page.
- **Docs:** quickstart, authentication, endpoint reference and examples. Use Connectors and Changelog naming.
- **MCP:** keep the existing connector and personal MCP key separate from workspace REST API keys.

**Deferred (not in 2.0 for now)**

- **Webhooks:** `member.created`, `member.confirmed`, `feedback.created`, `feedback.status_changed`, `changelog.published`, `email.bounced`.
- **Widget SDK:** `init`, `identify`, `open`, `on`, `embed`; signed identity via JWT.
- Deferred surfaces must not be promised on marketing, pricing or docs until they ship.

---

## 9. Performance and reliability

Phase 3 is complete. The shipped baseline is a 162.8 KB gzip entry bundle, deploy-time schema checks, a persistent shell and warmed route chunks. Remaining work is verification of public/edge performance and keeping Phase 4 surfaces lazy.

### Budgets

| Area | Target | Status |
|---|---|---|
| Cold start / schema | Deploy-time migrations; no boot DDL | Met in Phase 3 |
| Initial JS | < 180 KB gzip | Met: 162.8 KB |
| Route transition | Persistent shell, no remount | Met |
| Fonts | One variable family | Met |
| Errors | Sentry + request IDs | Met |
| Public community cache miss | ≤ 6 queries, edge hit > 90% | Verify in Phase 5 |
| Public LCP | < 1.2s | Verify in Phase 5 |
| App LCP | < 1.5s | Verify in Phase 5 |
| INP | < 100ms | Verify in Phase 5 |
| API p95 | < 200ms | Verify in Phase 4/5 |

### Shipped in Phase 3

- Deploy-time schema version gate; no boot DDL.
- Missing indexes, cursor pagination and no unbounded lists.
- Single-flight cache, edge caching, no CSRF cookie on public GETs, stripped `Set-Cookie` on cacheable responses.
- Durable job queue for email, webhooks and AI work with retries and dead-letter handling.
- Statement timeouts, session pool separation and a shared rate-limit store.
- Sentry, request IDs, slow-query logs and deploy-time schema health.
- Persistent app shell, lazy marketing/auth chunks and route warmth.
- Entry bundle reduced to 162.8 KB gzip.

### Remaining performance work

**Phase 4**

- Keep API and docs routes lazy-loaded; do not inflate the entry bundle.
- Verify API p95 and job retry behaviour under load.

**Phase 5**

- Load test Home, Waitlists, Settings, Connectors, Changelog and public pages.
- Re-measure public cache hit rate, public LCP, app LCP and INP.
- Re-check the 180 KB gzip ceiling after developer surfaces ship.
- Do not rebuild or restyle the UI during migration.

## 10. Pricing and packaging

Core principle: **unlimited members on every plan.** Free includes one community as a read-only surface; groups, API and MCP access start on Basic, and branding removal and custom domains start on Business. Arc Triage runs at 100 requests per community per day on Free, 500 on Basic and 1,500 on Business. Charge for surface area, not signups.

The shipped UI uses Free, Basic and Business. Do not rename these tiers in Phase 4.

| Plan (key) | Price | Includes |
|---|---|---|
| **Free** (`free`) | $0 | 1 waitlist, 1 community, unlimited members, own branding, basic referrals, roadmap and changelog, 100 Arc Triage requests/day, Waitimo branding, 1 editor; no member posts, groups or analytics |
| **Basic** (`pro`) | $10/mo | 5 waitlists, 1 community, unlimited members, groups, API and MCP, 500 Arc Triage requests/day, member posts/votes/comments, member analytics + CSV, custom sender name, 1 editor |
| **Business** (`team`) | $30/mo | Unlimited waitlists, custom domains, no Waitimo branding, API and MCP, 1,500 Arc Triage requests/day, 5 editors, priority support, everything in Basic |

- Keep current prices for 2.0. Add annual billing only after the Phase 4 API/packaging audit.
- Do not add an Enterprise tier. Remove any Enterprise fallback.
- Remove every claim the server cannot enforce.
- Keep “one workspace, one feedback board” as the model.
- The cardless Billing and Usage pages are the only pricing surfaces. Do not add a second feature matrix.
- Connectors and MCP do not change plan limits in Phase 4.

---

## 11. Execution plan

| Phase | Focus | Duration | Exit criteria |
|---|---|---|---|
| **0** | Decisions + baseline | 1 week | Kill list approved, migration designed, Sentry/budgets installed, feature freeze |
| **1** | Foundation + new shell | 3–4 weeks | New schema dual-write, persistent shell, new IA, onboarding publishes waitlist |
| **2** | Feedback loop | Done | Submit → status → roadmap → Changelog → notify works end to end |
| **3** | Speed + reliability | Done | Budgets met, no boot DDL, queue, cache, indexes |
| **4** | Developer platform + packaging | 2–3 weeks | API keys, REST API v1 and docs on the 2.0 UI; pricing matches server. Webhooks and widget SDK deferred. |
| **5** | Migration + launch | 1–2 weeks | Zero data loss, legacy redirects, load test, staged rollout; 2.0 UI untouched |

Phases 0–3 are complete. Phase 4 is signed off and in progress; webhooks and the widget SDK are deferred. Phase 5 follows once Phase 4 pricing truth and docs are done.

### Phase 1 details

- New tables: `workspace_members`, `feedback_items`, `feedback_votes`, `feedback_comments`, `releases`, `release_feedback`, `activity_events`, `email_deliveries`, `api_keys`, `webhooks`, `jobs`.
- Backfill: one member per distinct email across waitlist subscribers, member accounts, direct members.
- Dual-write, then switch reads, then retire old tables.
- New shell: `App.tsx`, `AppLayout.tsx`, `Sidebar.tsx`, `index.css`, `tailwind.config.ts`.
- New routes and redirects.
- Waitlist editor simplification.
- Onboarding rewrite.

### Phase 2 details

- Public feedback board, roadmap and Changelog.
- Persisted votes/comments/status.
- Owner inbox, bulk status, reply, internal notes.
- Changelog entry → shipped feedback → notify voters.
- Member notifications and email preferences.
- Remove split-brain feedback mirror and old roadmap/updates pages.
- Widget rebuild.

### Phase 3 details (shipped)

- Deploy-time schema version gate and no boot DDL.
- Indexes, cursor pagination, single-flight cache, edge caching and stripped cacheable cookies.
- Durable jobs, retries, dead-letter handling, statement timeouts and shared rate limits.
- Sentry, request IDs, slow-query logs and schema-version health.
- Persistent shell and route warming; 162.8 KB gzip entry bundle.

### Post-Phase 3 UI amendments (do not undo)

Phases 4–5 must build on this shipped UI, not replace it:

- Persistent shell and sidebar: Collect/Live lens, Live feedback status tabs, Changelog and Roadmap; settings swap in place.
- Cardless settings everywhere: `SettingsSection cardless`, hairline dividers, compact headers. Do not reintroduce card shells.
- Waitlists are cards with status, avatar, public link, globe/delete actions and a closed section.
- Account is Profile/Sessions/Security, MCP/Connectors, Data/Audit, Danger Zone. `/account/connectors` is canonical; `/account/integrations` remains an alias.
- Connectors has three cards and three detail pages. ChatGPT uses the plugin marketplace. opencode and Command Code use the personal MCP key.
- Changelog is the user-facing name. The internal `releases` table and `release_feedback` relations remain until Phase 5.
- Home checklist is brand-filled when collapsed and cardless-outlined only when expanded; collapsed top/bottom spacing is equal.
- Brand tokens are `#2E933C` in light mode and a lifted green in dark mode. Do not hardcode the old red.
- Status pages and 404/offline screens are the minimal centered layout with text actions.
- The landing eyebrow is a `2.0` badge linking to the `/2.0` launch page; the page is the only new marketing surface.
- Waitlist/community document titles use `Name | Waitlist`, not a middle dot.
- Connector list uses the standard account section header; detail back link sits in the header row.
- Bundle budget stays below the Phase 3 ceiling; new developer surfaces must be lazy-loaded.

### Phase 4 details

**Signed off 2026-11-08. Webhooks and the widget SDK are removed from the 2.0 scope.**

- **P4.1 API keys (shipped):** workspace-scoped, hashed, prefix-visible, read or read + write scoped, 30/90/365-day expiry, revocable, last-used tracking, owner/admin-only management in Account → API.
- **P4.2 REST API v1 (shipped):** `/api/v1` Bearer-key auth; members, waitlists, feedback and Changelog entries; cursor pagination; search/filter; write endpoints enforce the `write` scope; 120 requests/minute per key; OpenAPI at `/api/v1/openapi.json`. Keep `releases` as the storage name internally.
- **P4.5 Docs (partial):** add the REST API quickstart, authentication, endpoint reference and examples to `/docs/api`. Update every Account → Integrations reference to Connectors and every Release reference to Changelog.
- **P4.6 Pricing truth (in progress):** API access is enforced on Basic and Business. Every other plan claim must still map to a server-enforced limit; annual billing comes after this audit.
- **Deferred:** webhooks, widget SDK, and their delivery/queue metrics. Do not add their routes, docs or marketing claims in 2.0.
- MCP and Connectors: keep the three-card page, detail pages, inline back link and the manual opencode/Command Code connected switch. ChatGPT setup points at the published plugin marketplace; the other two use the personal key. Workspace API keys are separate from the personal MCP key.
- Packaging: reuse the cardless Billing and Usage pages. Do not add new plan-selection cards without a specific UX review.
- Analytics and admin surfaces are internal; do not add them back to the main nav.

### Phase 5 details

- Migrate data only. Do not rebuild or restyle the 2.0 UI during the migration.
- Redirect `/account/integrations` and `/account/integrations/*` to `/account/connectors` equivalents.
- Redirect legacy release URLs and editor routes to Changelog equivalents.
- Preserve public title format (`Name | Waitlist`) and custom-domain metadata.
- Re-run bundle budgets, Lighthouse and load tests against Home, Waitlists, Settings, Connectors, Changelog, `/2.0` and public pages.
- Staged rollout with rollback; keep old tables read-only for 30 days.

### Migration strategy

1. Add new tables and columns.
2. Dual-write from old paths.
3. Backfill in batches.
4. Switch reads behind feature flags.
5. Keep old tables read-only for rollback.
6. Redirect old public URLs and legacy `/account/integrations` / release routes.
7. Drop old tables after 30 days.
8. Dry run on a production snapshot.

---

## 12. Metrics

**North star:** monthly workspaces with a closed loop — feedback → status → Changelog → notified.

Not daily active workspaces. Not “tasks completed.” Not notification opens.

**Activation**

- Time to published waitlist < 5 minutes.
- % of new workspaces that publish in the first session.
- % that enable feedback.

**Loop**

- % of feedback triaged within 7 days.
- % of shipped feedback linked to a Changelog entry.
- % of voters notified when a Changelog entry publishes.
- Waitlist → member → feedback conversion.
- Member return rate to the feedback board.

**Retention**

- 30/90-day workspace retention.
- Paid workspace churn < 3%/month.
- API key adoption and Connectors setup completion.

**Performance**

- Cold start, API p95, LCP, INP, error rate, email deliverability.

**Guardrails**

- Notification opt-outs, unsubscribe rate, email bounce/complaint rate.

---

## 13. Risks and non-goals

### Risks

- Freezing Groups and splitting WaitBase may upset existing users → preserve data, hide nav, communicate, legacy flag.
- Identity migration risk → dual-write, backfill, dry run, rollback.
- Public SSR complexity → fallback to optimized SPA.
- Pricing changes → grandfather existing customers.
- Scope creep → enforce the kill list.
- SEO/redirects → canonical URL map and 301s.
- Email deliverability → warmup, DMARC, suppression, delivery log.

### Non-goals for 2.0

- No Today/needs-you queue.
- No CRM, pipeline, segments, or contact timeline product.
- No campaigns, automations, or visual email builder.
- No general forum beyond the Feedback board; no groups, DMs, or events.
- No native mobile apps, PWA push, or live chat.
- No AI dashboards or AI support agents.
- No new marketing surfaces beyond the 2.0 launch page.
- No rewrite of the waitlist loop.

---

## 14. Locked decisions

These were decided during Phases 0–3. Do not reopen them in Phase 4.

1. **Live mode = the existing Stream becomes the feedback/community surface.** Keep member posts and comments; add votes, status, roadmap and Changelog; freeze Groups.
2. **One workspace, one public site, one feedback board.** No separate community object.
3. **WaitBase/Stack stays outside the Waitimo main nav.** Preserve legacy paths and data; do not fold it back into the 2.0 shell.
4. **Broadcast stays** as a simple composer in Live → People. No campaigns or automations.
5. **Pricing stays Free / Basic / Business at $0 / $10 / $30.** No reprice in Phase 4; annual billing comes later.
6. **Developer platform ships in Phase 4**, after the 2.0 UI and loop are stable.
7. **Changelog is the user-facing name.** `releases` remains the internal table until the Phase 5 migration.

## 15. Next step

Phases 0–3 are shipped and Phase 4 was signed off on 2026-11-08. The 2.0 developer scope is now API keys plus REST API v1; webhooks and the widget SDK are deferred.

1. Keep API keys and REST API endpoints lazy-loaded and out of the entry bundle.
2. Finish the Phase 4 docs and pricing-truth pass; do not add webhook or widget promises.
3. Draft the Phase 5 redirect map for `/account/integrations`, legacy release URLs and old public routes.
4. Run Phase 5 data migration only after the Phase 4 bundle and API budgets are recorded.
