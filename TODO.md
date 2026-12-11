# Waitmo — Build to Launch TODO

**Goal:** ship Waitmo to real users as _the platform for running product betas_:
**Waitlist → Invite → Beta → Communicate → Graduate.**

This list is ordered by what blocks real users first. `P0` = do before anyone outside the team can sign up.
Sizes: **S** ≤ 1 day, **M** 1–3 days, **L** 1–2 weeks.

---

## Progress log

- **2026-09-30 10:53 UTC — ~15%.** Baseline after committing all prior work: signup loop pages, pending signup state, answer display, and the first DB-backed community/group surfaces were the only items done.
- **2026-09-30 11:07 UTC — ~20%.** Phase 0.2, most of Phase 0.3 and all of Phase 1.1 shipped: truthful signup status, paused/full public states, error/rate-limit hardening, List-Unsubscribe + PUBLIC_URL email, CI workflow, repaired migration journal, config cleanup, long-text fields and CSV import. See the checked items below.
- **2026-09-30 11:28 UTC — ~22%.** Phase 1.2 bulk work shipped: `POST /subscribers/bulk` (approve/decline/resend/delete), row selection + select-all in the shared DataTable, a bulk action bar on the subscribers page and the "Beta pipeline" stat card on project home. Full status pipeline, invitations and portal remain.

---

## Where we are today

Already working (verified in code):

- Waitlist CRUD, templates, branding, public page at `/w/:slug` (`server/routes/waitlists.ts`, `client/src/pages/WaitlistEditorPage.tsx`)
- Double opt-in end-to-end: confirm page, unsubscribe page, pending-signup success state, one-click unsubscribe headers
- Truthful publish states: draft / live / paused / full, enforced at subscribe and confirm time
- Referral links/boosts, subscriber list + CSV export **and CSV import**, project analytics
- Team projects, auth (scrypt, TOTP, sessions), Stripe billing + plan caps
- Community drafts, publishing, groups, group streams and member profiles backed by Postgres
- CI (typecheck + tests with Postgres), repaired migration journal, sanitized 5xx errors
- Deployed: Cloudflare Pages frontend + Pages Function proxy → Render API + Neon Postgres

Not working yet (the gap this list closes):

- No approvals, invitations, member portal, announcements, or access groups — you can collect emails but not actually _run a beta_
- Community feed/roadmap/changelog insights are still localStorage prototypes; group streams are real
- Production hardening gaps: no error tracking, no uptime monitor, no SPF/DKIM/DMARC docs, `og-image.png` still missing

---

## Phase 0 — Launch blockers (must finish before real users)

### 0.1 Fix the broken signup loop

- [x] **Client route `/w/:slug/confirmed?token=`** — ConfirmPage that POSTs to `/api/public/waitlists/:slug/confirm`, then shows position + referral link (or "link expired"). **S** — done 2026-09-30 11:07 UTC.
- [x] **Client route `/unsubscribe?token=`** — UnsubscribePage that POSTs to `/api/public/waitlists/unsubscribe` and shows a rejoin option. **S** — done 2026-09-30 11:07 UTC.
- [x] **Fix public form success handling** — pending signups now render a "check your inbox to confirm" state; the position/referral state only shows for the preview mock. **S** — done 2026-09-30 11:07 UTC.
- [ ] E2E test: subscribe → confirmation email link → confirmed page → position email → unsubscribe → rejoin. **M** — signup-state logic is unit tested, full HTTP loop still open.

### 0.2 Make waitlist status truthful

- [x] Gate subscribe/confirm on `published`, return clear paused/full errors, and enforce the plan cap at both entry points (`waitlistSignupState` in `shared/waitlist.ts`). **S** — done 2026-09-30 11:07 UTC.
- [x] Surface `paused` in the editor (Pause signups switch on the publish tab) and render branded paused/full states on the public page (`WaitlistRenderer` closed state). **M** — done 2026-09-30 11:07 UTC.

### 0.3 Production safety

- [x] **Repair migrations** — appended journal entries for `0024`–`0039` so `db:migrate` applies every migration; running migrations as a Render deploy step is still a deploy-config task. **M** — done 2026-09-30 11:07 UTC.
- [x] **CI gate** — added `.github/workflows/ci.yml` running `npm ci`, `db:push`, `npm run check` and `npm test` with a Postgres service. ESLint + a `lint` script are still open. **M** — done 2026-09-30 11:07 UTC.
- [ ] **Error tracking + uptime** — Sentry (server + client) and an external monitor on `/api/health` still to add. **S**
- [x] **Stop leaking `err.message`** in API 500s (5xx responses now return a generic message) and rate-limit the 2FA / account / invite / avatar routes (bulk-invite included). **S** — done 2026-09-30 11:07 UTC.
- [~] **Email deliverability** — done 2026-09-30 11:07 UTC: `List-Unsubscribe` + `List-Unsubscribe-Post` with an RFC 8058 one-click endpoint, template links now use `PUBLIC_URL`, dead `/home/mail` CTA points at `/projects/home`. Still open: SPF/DKIM/DMARC docs and `og-image.png`.
- [ ] **Hide or finish mock surfaces** — community, groups and group streams are now DB-backed; feed posts, roadmap and changelog insights are still localStorage. `/docs` and `/blog` ComingSoon pages still need finishing or removal. **S**
- [x] **Config cleanup** — removed the stale GitHub App / Parallel env blocks and `docs/github-app-setup.md`, deleted the unused `server/lib/parallel.ts`. **S** — done 2026-09-30 11:07 UTC.

---

## Phase 1 — Beta 1.0: actually run a beta

### 1.1 Applications (richer waitlist intake)

- [x] Extend form field types with **long text** (use case); the section-style Form tab surfaces custom fields with required flags and type pickers. **S** — done 2026-09-30 11:07 UTC.
- [x] Application answers are stored in `waitlist_subscribers.fields` and shown in the subscriber list + detail drawer. **S** — done 2026-09-30 11:07 UTC.
- [x] **CSV import** of existing applicants (`POST /api/waitlists/:id/subscribers/import`) with email dedupe, invalid-row reporting and plan-cap enforcement; Import CSV dialog on the subscribers page. **M** — done 2026-09-30 11:07 UTC.

### 1.2 Approvals

- [~] Expand subscriber statuses: `pending → applied → approved → invited → active → rejected` — partial 2026-09-30 11:30 UTC: decisions ride on the existing `pending`/`confirmed` + community `pending`/`approved`/`rejected` model; the full applied/invited/active pipeline waits on the portal (1.4). **M**
- [x] API: `POST /api/waitlists/:id/subscribers/bulk` (approve/reject/resend/delete with `ids[]`, per-row skip reporting) plus the existing single review + resend routes. **M** — done 2026-09-30 11:30 UTC.
- [x] Approvals queue UI: status tabs + counts already exist, and the subscribers table now has row checkboxes, select-all and a bulk action bar (approve / decline / resend / delete with inline confirm). Extend `SubscribersPage.tsx`. **L** — done 2026-09-30 11:30 UTC; per-row rejection reason stays in the drawer.
- [x] Project stat strip: "Beta pipeline" card on the project home showing in review / members / declined counts. **S** — done 2026-09-30 11:30 UTC.

### 1.3 Invitations

- [ ] Invite email template: "You're in" with portal magic link + optional seat/group + start date (`server/lib/waitlist/emails.ts` already has the branded layout to reuse). **M**
- [ ] Send on approval (auto) or by hand; record `invitedAt`, `inviteToken` (expiring), `inviteCount`, resend throttling. **M**
- [ ] Invitation accept flow: `/invite/beta/:token` → creates member session, marks subscriber `active`, lands in the portal. **M**

### 1.4 Branded beta member portal

- [ ] Member identity separate from project users: `beta_members` (or subscriber-scoped session) with email magic-link login, no password. **L**
- [ ] Portal routes under `/:projectSlug/beta` (or `/beta/:slug`) with per-beta branding from the waitlist config (logo, accent, theme). **L**
- [ ] Layout per the plan: **Welcome** (name + "you're one of N testers") → **What's new** → **Announcements** → **Access / Account / Help**. **M**
- [ ] Member session middleware + logout + "email me a link" recovery; rate-limit and expire links. **M**

### 1.5 Announcements

- [ ] `announcements` table (beta/waitlist scope, title, body markdown, version tag, status draft/sent, publishedAt, createdBy) + CRUD API. **M**
- [ ] Compose UI in the project: markdown editor, preview, audience = all members or a group, send-now; **email the announcement** via Resend/Brevo with per-member unsubscribe. **L**
- [ ] Portal "What's new" and "Announcements" feed backed by the same table; read/unread state per member. **M**

### 1.6 Access management (groups)

- [ ] `beta_groups` (name, description, color) + `beta_group_members` join table; CRUD API. **M**
- [ ] Seed defaults: Beta 1, Beta 2, Early Access, VIP testers. **S**
- [ ] Assign members to groups individually or in bulk; group counts on the dashboard. **M**
- [ ] Gate portal content/announcements/features by group (`visibleToGroups[]`), so VIPs see different announcements than Beta 2. **M**
- [ ] Optional: per-group invite caps and waitlist promotion (auto-approve from queue when a group needs seats). **M**

---

## Phase 2 — Beta 1.5: operate the beta

- [ ] **Segments** — saved filters (status, group, answers, activity) reusable in the subscriber view and announcement targeting. **M**
- [ ] **Member activity** — last seen, portal visits, announcements read, invite accepted; activity column + per-member timeline. **M**
- [ ] **Email campaigns** — send a one-off email to a segment/group, with unsubscribe + delivery logs (reuse announcement infrastructure, add scheduling). **L**
- [ ] **Onboarding** — checklist per invited member (accept invite → open portal → complete profile → first action), progress visible to the founder. **M**
- [ ] **Bulk operations polish** — reject with reason, re-invite, move groups, delete, export selection. **S**

---

## Phase 3 — Beta 2.0: feedback loop (make the prototypes real)

- [~] Back the community/feedback/roadmap/changelog UI with real tables + APIs (`posts`, `votes`, `comments`, `roadmap_items`, `changelog_entries`) — partial 2026-09-30 11:07 UTC: communities, groups, group posts/comments and member profiles are DB-backed; main feed posts, votes and roadmap/changelog entries are still localStorage. **L**
- [ ] Member-authored feedback/bug reports from the portal (members only, not the public). **M**
- [ ] Public roadmap + changelog pages served from DB (marketing `Roadmap.tsx`/`Changelog.tsx` are hardcoded arrays today). **M**
- [ ] Bug report fields: steps, expected/actual, environment, screenshot upload (blob storage exists). **M**
- [ ] Notification emails: "your feedback shipped", status-change emails. **M**

---

## Phase 4 — Beta 3.0: AI & research

- [ ] AI feedback analysis: cluster/duplicate detection, sentiment, "top requested" summaries. **L**
- [ ] User research: interview scheduling/notes linked to members, survey sends. **L**
- [ ] Product insights: beta → launch readiness report (activation, retention of testers, request trends). **L**

---

## Positioning / marketing (do in parallel with Phase 1)

- [ ] Rewrite landing + pricing copy from "waitlist software" to **"the platform for running product betas"** / "Launch your beta without Discord, spreadsheets, and email chains." Update `HomePage.tsx`, `Features.tsx`, `Pricing.tsx`, meta/OG copy. **M**
- [ ] Publish one end-to-end demo beta (Acme Beta) with public link, so "request access" can be tried for real. **S**
- [x] Pricing: waitlist members are unlimited on every plan (including Free); plans differentiate on waitlists, domains, branding and team tools. **M** — done 2026-10-27

---

## Launch-day checklist

- [ ] Run migrations on the production DB and verify `_journal.json` matches applied files
- [ ] `ALLOW_AUTH=true`, `SESSION_SECRET`, `PUBLIC_URL`, `STRIPE_*`, `RESEND_*` all set on Render; `ENCRYPTION_KEY` format validated at boot
- [ ] `npm run check` + `npm test` green; smoke: create beta → publish → apply → confirm → approve → invite → portal login → announcement → unsubscribe
- [ ] Uptime monitor + Sentry receiving events; test alert fires
- [ ] Resend/Brevo domain verified; send test email to Gmail/Outlook and confirm not in spam (SPF/DKIM/DMARC pass)
- [ ] Cloudflare: custom domain + TLS, `API_ORIGIN` set, pages.dev redirect on
- [ ] Backup/restore: confirm Neon point-in-time recovery and take a snapshot before launch
- [ ] Support path: monitored inbox + status page link in footer

---

## Explicitly deferred (say no for now)

- Full UserJot feature parity (feedback boards, public voting) before the beta platform is genuinely useful
- Public API/webhooks, Zapier, Slack/Discord integrations
- Mobile apps, SSO/SAML, white-label custom domains for beta portals
