# Waitimo launch readiness — audit and remediation plan

**Status:** In progress — P0 code, community launch, typecheck, build and the full DB suite are done; release actions and ops remain  
**Started:** 2026-11-04  
**Scope:** Full app (Waitimo core, Stack, tenant/public pages, API, SEO)  
**Launch target:** Next day — Stack is in scope.

This document is the live source of truth for the launch audit. Update the checkboxes and the status table as work lands. Do not mark an item done until it is implemented and typechecked.

---

## Status legend

- `[ ]` Not started
- `[~]` In progress
- `[x]` Done and verified
- `[!]` Blocked / needs a decision
- `[-]` Deliberately deferred, with the launch surface removed or hidden

## Launch verdict

**No-go until the release actions are cleared.** The remaining P0 code items are in place, typecheck passes, and the full suite now passes against a disposable Postgres. The working tree is still uncommitted, the production migrations/admin password have not been applied, and the staging smoke/ops checklist is still open. The prior SEO audit in `docs/seo-fixes.md` is refreshed; this document remains the source of truth.

> **Correction 2026-11-05:** the earlier entry claiming a completed “Launch community” control was wrong. Launch community is the board’s public/private launch feature, not the Stage page’s Go Live retry. The feature is now implemented: public in Collect means waitlist subscribers, public in Live means everyone, and private stays approved members/team. DB-backed route verification now passes in the full suite. See “Community launch” under P1 missing UI.

> **Critical environment warning:** the shell `DATABASE_URL` points at the production Neon database (`ep-silent-bread-…-pooler.eu-central-1.aws.neon.tech/neondb`). Do **not** run `npm test`, `npm run db:push`, `db:migrate` or scripts against this shell without pointing `DATABASE_URL` at a disposable test database. An earlier `npm test` attempt was aborted after 180s; inspect the production DB for stray `*-test-*` / `launch-*` fixtures before launch.

---

## P0 — must fix before public traffic

### P0.1 Deploy integrity

- [ ] Commit all Stack source, assets and the newsletter route; push `main`.
- [ ] Verify a clean clone builds: `npm ci && npm run check && npm run build`.

Evidence:

- `git status` has 60+ untracked files, including `client/src/components/stack/*`, `client/src/lib/stack-*.ts`, `client/src/lib/i18n.ts`, `client/src/lib/live-translate.ts`, `server/routes/newsletter.ts`, all Stack images and `stack-demo/`.
- `client/src/App.tsx:14` and `server/routes.ts:30` import untracked files.
- Local `main` is behind `origin/main` by 3 commits.
- Render and Cloudflare Pages build from Git (`render.yaml`, `.github/workflows/deploy-cloudflare-pages.yml`).

Minimal fix: stage everything intended for launch, commit, push, and build from a fresh checkout.

> Note: actual commit/push is a release action. Do not mark this done until the repository state is clean.

### P0.2 Community admission loop

- [x] First community launch admits all confirmed pending members when the waitlist door is open, except `manual` review.
- [x] New communities default to an open waitlist door (`allowWaitlistJoin: true`) or the default copy explains the pending state.
- [x] Members page exposes an “Applications” filter backed by `communityStatus=pending`.
- [x] Confirmation/receipt copy matches the actual approval mode.
- [x] Docs copy matches the shipped admission behaviour (but not yet the corrected launch/visibility model — see below).

Evidence:

- `shared/community.ts` defaults new communities to `allowWaitlistJoin: true`.
- `server/routes/waitlists.ts` admits confirmed pending members on the first community launch unless approval is `manual`; later launches clear only the legacy `on_launch` queue.
- `shared/waitlist.ts` and the receipt email distinguish `on_launch`, `manual` review and closed-door `on_join`.
- `client/src/pages/SubscribersPage.tsx` exposes the Applications filter and count.
- `client/src/pages/DocsPage.tsx` matches the shipped launch/admission behaviour.

### P0.3 Upload security / stored XSS

- [x] Validate image MIME and magic bytes on every image upload.
- [x] Reject SVG/HTML/JS as inline images.
- [x] Never trust the client filename extension.
- [x] Serve arbitrary attachments with `Content-Disposition: attachment` and `nosniff`, or from a separate origin.
- [x] Add a total upload size/rate guard. Every multipart route shares a 25 MB/file, 50 MB/request cap and a shared upload rate limit.

Evidence:

- `server/lib/uploads.ts` detects PNG/JPEG/GIF/WebP/AVIF magic bytes and rejects dangerous extensions.
- `server/routes/helpers.ts` applies the shared 25 MB/file, 50 MB/request, file-count and rate guard to every multipart route.
- Image endpoints in `server/routes/remaining.ts`, `waitlists.ts`, `communities.ts`, `member.ts` and `featured.ts` call `validateImageUpload`.
- `server/routes/objects.ts` serves non-images as `application/octet-stream` with attachment disposition, `nosniff` and a sandbox CSP.

### P0.4 Blob deletion / path traversal

- [x] Remove or confine the legacy `/uploads/` local-disk branch.
- [x] Validate ownership before deleting avatars, logos and attachment objects.
- [x] Reject arbitrary `/api/objects/...` values in `logoUrl`; store keys separately from URLs.

Evidence:

- `server/blob-storage.ts` no longer serves local `/uploads/`; deletion goes through owned-prefix checks.
- `server/routes/remaining.ts` validates avatar/logo keys before deletion and rejects arbitrary `/api/objects/...` logo values.
- `server/lib/project-logo.ts` only accepts stored logos under `project-logos/`.

### P0.5 Confirmation token replay / brute force

- [x] Replaying an already-confirmed token must never mint a session.
- [x] Make the confirmation token read-only after success: replay never mints a session, and `/confirm` now has its own attempt cap.
- [x] Add attempt caps to `/verify` and `/confirm`. `/verify` has 5 attempts/15 min per waitlist+email; `/confirm` has 20 attempts/15 min per waitlist+IP.
- [x] Keep the 6-digit code UX but stop it acting as a reusable login credential.

Evidence:

- `server/routes/waitlists.ts` only establishes a board session when the subscriber was not already confirmed.
- `/verify` caps guesses at 5 per waitlist+email per 15 minutes; `/confirm` caps guesses at 20 per waitlist+IP per 15 minutes.
- The 6-digit code stays available for OTP entry, but a replayed confirmed token only returns the read-only receipt.

### P0.6 Editor data loss

- [x] Waitlist save updates the detail query cache, not only the list.
- [x] Saves requested during an in-flight save are queued and run afterwards.
- [x] Waitlist, Community and Feedback editors flush on `pagehide`/`visibilitychange`.
- [x] Workspace switching closes record-scoped editors or resets their state.
- [x] Community editor clears/rejects the previous workspace draft before saving.

Evidence:

- `client/src/pages/WaitlistEditorPage.tsx:92,254-286,327-335`.
- `client/src/lib/queryClient.ts:90` (5-minute stale time).
- `client/src/pages/CommunityEditorPage.tsx:172-306,325-359`.
- `client/src/pages/FeedbackEditorPage.tsx:228-233`.
- `client/src/pages/SubscribersPage.tsx:1193-1228`.

### P0.7 Seeded platform-admin credential

- [x] Remove the fixed hash/reset from `migrations/0028_admin_singleton.sql`.
- [ ] Rotate any deployed admin credential that used it. Run `npm run admin:password` with a fresh `ADMIN_EMAIL`/`ADMIN_PASSWORD` after applying migrations.
- [ ] Confirm no production `platform_admin.email` remains on the seeded hash.

Evidence: `migrations/0028_admin_singleton.sql:67-71`.

### P0.8 Standalone auth host (`auth.waitimo.com`)

- [x] Build only the auth/onboarding routes into `dist/auth`; the dashboard HomePage chunk is no longer emitted.
- [x] Narrow the auth host in the Pages middleware: only `/auth/*`, built assets, `/api/auth/*`, `/api/config`, `/api/csrf`, `/api/me`, `/api/onboarding/*`, `/api/projects/autofill` and `/api/objects/*`; all other API paths 404 and non-auth pages redirect to `waitimo.com`.
- [x] Add strict auth-host security headers: CSP with `frame-ancestors 'none'`, HSTS, `X-Frame-Options: DENY`, no-referrer, permissions policy and noindex.
- [x] Cache auth HTML as `no-store`, cache hashed assets immutably, return 404 for missing asset hashes instead of the SPA shell, and serve a noindex `robots.txt`.
- [x] Add per-route auth titles, a static boot state, reduced font loading and a local/Replit dev-host exception so development no longer redirects to production auth.
- [x] Deployed the updated bundle to the `waitimo-auth` Pages project (`auth.waitimo.com`) and set production `pages.dev` to 404.
- [ ] Deploy the API change that adds `GET /api/csrf` (the client falls back to `/api/config` until then).

---

## P1 — launch-significant security

- [x] Use `safeUserPayload()` for `PUT /api/me` and `/api/me/avatar` (stop leaking `totpSecret`, reset tokens, `sessionVersion`). `server/routes/remaining.ts:838-857`.
- [x] Restrict MCP API keys to an explicit allowlist; use `requireSessionAuth` for credential/account routes. API keys now only reach the MCP tool endpoints.
- [x] Make 2FA status a POST and bind challenges to the browser session. Challenges are bound to the session that started them; the email magic link may rebind a new browser.
- [~] Fail closed when `PUBLIC_URL` is missing in production; never build reset links from request headers. Password-reset emails now use `getCanonicalPublicUrl()`; other security mails still use `getPublicUrl()`.
- [x] Return safe DTOs for subscriber detail and project members (no `confirmToken`, `unsubscribeToken`, `inviteToken`, IP). `server/routes/waitlists.ts:1427-1574,1610-1621`, `server/routes/remaining.ts:771-777`.
- [x] Only return reward codes/URLs when the gate is met. `server/routes/waitlists.ts:642-649`.
- [x] Filter `listProjects()` by active membership status. `server/storage.ts:321-339`.
- [x] Fix open redirects: `safeNext`, broadcast click target, owner-controlled `customDomain`. Broadcast targets are HMAC-signed and custom domains are validated and preserved server-side.
- [x] Escape CSV formula-leading characters on export.
- [x] Fix the auth CSRF bootstrap: `/api/csrf` mints a token on a safe request, the client refresh preflights unsafe requests without a cookie and replays once on a stale token, and logout/account deletion clear `XSRF-TOKEN`.
- [ ] Move rate limits/lockouts to a shared store for multi-instance production; tighten trusted-proxy/audit IP handling.
- [ ] Rotate the `.env.local` Neon S3/Vercel credentials; do not ship that file in any artifact.

---

## P1 — missing UI / UI not wired

- [x] Unhide the Widget (`Sidebar.tsx:250`) and give it an active nav state.
- [x] Keep waitlists collecting signups in Live. The public page no longer swaps the form for a “Get started” storefront; forms, referrals and analytics keep working.
- [x] Waitlist lifecycle statuses: Live, Paused, Closed and Draft. Pause and permanent close use the shared `TinyToggle` in the Publish panel; row badges use icon-led status pills. Closing is enforced by the status API; closed pages show a closed notice and reject signups.
- [x] Show the status badge in the waitlist rows and analytics breakdown, with the public-page link available for Live, Paused and Closed.
- [x] Add row-level waitlist deletion with a confirmation modal (the editor danger zone keeps its type-to-confirm delete).
- [~] **Community launch:** “Launch community” is the board’s public/private launch control, separate from moving the workspace to Live. Code is in place; DB-level route verification is still pending.
  - [x] In Collect, a public community is visible to that workspace’s waitlist subscribers only; it is not open to the internet.
  - [x] In Live, a public community is open to everyone.
  - [x] Private communities stay limited to approved members and the workspace team in both stages.
- [x] Go Live keeps an already-launched board’s chosen visibility. Only an unlaunched board is auto-launched, as public, with the existing retry path.
- [x] Use `client/src/components/community/CommunityLaunchSection.tsx` and give it stage-aware public/private copy.
- [~] Noindex a public Collect-stage community. Public API reads send `X-Robots-Tag: noindex`, the client meta tag follows `audience`, the widget hides non-Live public boards, and custom-domain pages noindex non-public payloads. The initial server-rendered shell is still not audience-checked, which is tracked by the existing server-side indexing item.
- [x] Add a retry path after a failed community auto-launch during Go Live. A retry banner/action is on the Stage page.
- [x] Fix “Create launch” after waitlist creation (it currently opens a disabled dialog on drafts).
- [x] Make Publish obvious on mobile; disable Copy link for drafts or label it as a draft preview. Copy link is disabled for drafts and the Publish tool keeps its label on mobile.
- [x] Add a waitlist slug editor or remove the promise in the create dialog.
- [-] Build workspace team/member management or remove team-seat claims. Deferred; team-seat claims removed from `llms.txt` and agent content. Server member routes remain.
- [x] Remove the dead “Add Attachment” button or wire it.
- [x] Replace the billing `/support` link with `/contact`.
- [x] Replace the wrong-product welcome email with waitlist next steps.

---

## P1 — UX / navigation / complexity

- [x] Keep Community/Roadmap/Changelog reachable in Collect.
- [x] Collapse the four Feedback nav rows into one entry with status filters.
- [~] Centralise `canWrite`/`canManageStage`; hide/disable write controls for viewers. Stage is now role-gated and shows a view-only banner; other editors still expose write controls to viewers.
- [ ] Remove duplicate Access, Share/Launch and Danger Zone surfaces.
- [x] Stop record editors remaining open after a workspace switch.
- [ ] Add onboarding progress/back and a starter waitlist or first-run checklist.
- [ ] Simplify the waitlist editor to Content + Publish first; move advanced tools behind “Advanced”.
- [x] Fix mobile drawer/menu accessibility (dialog semantics, Escape, focus trap, arrow keys).
- [x] Raise contrast for faint/success/warning text and enlarge colour swatches/toggles. Global tokens, colour swatches and switches were updated.

---

## P1 — data loading / reliability

- [x] Fix the encrypted cache so signed-in reloads restore data, or drop the encryption.
- [x] Add error/retry states: Home stats, Widget page, Changelog/Roadmap/Feedback editors. Community roadmap/changelog list pages now show a retry state too.
- [x] Add a confirmation step to `/unsubscribe` (no mutation on page load).
- [x] Treat 401 from `/api/projects` as session expiry, not an empty workspace list.
- [~] Unify community overview query keys. The sidebar, editors and published board share the `community`/`community-insights` families; a few per-surface keys remain.
- [x] Fix stale invalidations for subscriber/analytics/waitlist/community mutations. Member status/import now invalidates analytics; waitlist and community keys stay in step.
- [~] Add request timeouts/aborts and a save timeout. React Query, mutations and the community API client now time out; a few direct `fetch` call sites remain.
- [ ] Reduce server hot-path work: request-time DDL, feedback backfill on read, per-day correlated analytics, sequential group invites, member-search indexes.

---

## P1 — branding / UI consistency

- [x] One Stack colour. Current conflict: `#D97757` in `StackBranding.tsx:27`/`index.css` vs `#427AA1` in `shared/seo-html.ts:449-450`.
- [~] Replace old olive `#698F3F` / `hsl(88.5 38.8% 40.5%)` from waitlist/community/widget defaults, previews and the boot splash. Defaults, previews, widget fallback and boot splash are updated; the intentional `.waitimo-green` theme remains.
- [x] Fix dark mode settings fields (`!bg-white`) and `text-charcoal` in Subprocessors.
- [x] Remove the hardcoded black Stack CTA.
- [x] Fix Stack light-theme muted contrast.
- [~] Add legal-entity details; unify support/privacy/security inboxes. Inboxes default to `hello@waitimo.com`; legal-entity details still need the registered company information.
- [~] Normalise terminology: Sign in/Log in, Metrics/Analytics, Stage/Launch/Publish, Stack/Stacks, Members/subscribers. Docs and several strings were corrected; the wider copy sweep remains.
- [ ] Consider one icon set and shared card/button/input primitives after launch.

---

## P1 — SEO / metadata

- [x] Make WaitBase/Stack-host metadata path-aware (`devbase.waitimo.com/home|browse|top|<id>` currently renders “Page Not Found” + noindex).
- [x] Choose one Stack canonical origin and align sitemap, llms.txt, OG and redirects. Main-path canonical is used in the sitemap, head injection and `llms.txt`.
- [~] Add tenant/custom-domain initial metadata: title, description, canonical, OG, JSON-LD, customer brand. Client-side tenant head added; the initial tenant HTML is still a bare `Loading…` shell.
- [x] Noindex tenant auth, confirmation, unsubscribe, private and not-found pages.
- [~] Make indexing state-aware: noindex/404 drafts, private communities and public Collect-stage communities, invalid Stack IDs, mock launches and redirect aliases. Legacy `/w`/`/c`, Stack aliases, mock launches and the client/API noindex for Collect public boards are handled; server-side draft/private/Collect state is still not checked before HTML injection.
- [x] 301 or noindex legacy `/w/:slug` and `/c/:slug`.
- [ ] Generate a sitemap for published waitlists, communities and launches (or defer and document).
- [x] Add Product/WebPage schema to launch pages; remove `/ai` FAQPage or render the FAQs. `/ai` now renders the same three FAQs its schema describes.
- [x] Remove duplicate 10-family font loading; preload only what is used.
- [~] Shrink the 1.9 MB hero, the 136 KB global symbol preload and oversized logo images. Global symbol preload removed and logo dimensions added; the hero and source images are unchanged.
- [x] Fix the ChatGPT plugin verification placeholder and stale Launchboard manifest.
- [x] Update stale `docs/seo-fixes.md`. A 2026-11-04 follow-up records the canonical Stack link and rendered `/ai` FAQs.

---

## What is already solid

Password scrypt hashing with timing-safe compare, session regeneration, CSRF double-submit, secure/httpOnly cookies, Helmet/CSP/HSTS, Stripe signature verification, parameterised SQL, DOMPurify on custom HTML, most project authorization, double opt-in, public waitlist state handling, chunk-load retry, route prefetching, and the main loading/error/empty states on Waitlists, Members, Analytics, Rewards, Groups and ProtectedRoute.

---

## Execution order

1. Tracking doc (this file).
2. Stack deploy integrity + clean build.
3. Community admission + Applications filter + copy.
4. Community launch (public/private) + Collect/Live audience scoping.
5. Upload validation, object serving, blob deletion ownership.
6. Safe user payloads, MCP session-only routes, admin migration.
7. Confirmation replay + attempt caps.
8. Editor save/cache/flush + unsubscribe confirm.
9. Stack host SEO + branding/theme fixes.
10. Data-loading error states + 401 handling.
11. UX wiring (widget, publish, create launch, viewer roles, welcome email).
12. Typecheck, build, tests, final smoke checklist.

---

## Live progress log

| Time (UTC) | Item | Result |
|---|---|---|
| 2026-11-04 | Audit completed | P0/P1 list captured above |
| 2026-11-04 | Tracking doc created | This file |
| 2026-11-04 | P0 code remediation | Community admission, uploads, blob deletion, confirmation replay, editor data loss, admin seed |
| 2026-11-04 | P1 security remediation | Safe user payloads, session-only credential routes, 2FA POST, reset URL, safe DTOs, reward gating, active memberships, CSV escaping |
| 2026-11-04 | UI/wiring + branding | Widget nav, launch retry, publish flow, slug editor, welcome email, Stack colour/manifest, dark-mode fields, olive cleanup, plugin manifest |
| 2026-11-04 | SEO + data loading | Stack host metadata, tenant head/noindex, legacy noindex, cache restore, error states, unsubscribe confirmation, 401 handling |
| 2026-11-04 | Verification | Typecheck passes; 31 pure metadata tests pass; DB tests not safe to run yet |
| 2026-11-04 | Continuation pass | Upload guard, `/confirm` cap, MCP allowlist, 2FA session binding, signed broadcast clicks, custom-domain hardening, nav/a11y/contrast, timeouts, list error states |
| 2026-11-04 | Verification (continuation) | Typecheck and production build pass; 53 pure metadata/host/broadcast/agent tests pass; DB suite still not run |
| 2026-11-04 | Remaining | Commit/push, migrations, admin password, test DB, fixture inspection, credential rotation, smoke test |
| 2026-11-05 | Audit correction | Removed the false “Launch community complete” claim; recorded the public/private launch feature and Collect-vs-Live audience rules |
| 2026-11-05 | Community launch implemented | Public/private launch, Collect = waitlist subscribers, Live = everyone, private = approved/team; widget, member auth, docs and noindex updated |
| 2026-11-05 | Verification | Typecheck passes; production build passes; pure suite: 57 pass, 1 DB test skipped (includes audience and waitlist-status tests) |
| 2026-11-05 | Waitlist lifecycle | Live signups restored; closed status + permanent close; status badges; row delete |
| 2026-11-05 | Auth CSRF | `/api/csrf` bootstrap, client preflight/replay, logout cookie clear |
| 2026-11-05 | Auth host | Slim auth/onboarding bundle, strict host middleware/CSP, dev-host exception; `waitimo-auth` now Git-connected and deployed to auth.waitimo.com |
| 2026-11-05 | WaitBase host | Cloudflare project `waitimo-launchboard` renamed `devbase`; custom domain moved to `devbase.waitimo.com`; `launchboard.waitimo.com` DNS/custom domain removed; host code/docs updated |
| 2026-11-05 | Navigation | Removed the three-group waitlist sub-nav; Live main nav has Home, Members and Community; Waitlists stays in Settings |
| 2026-11-05 | Settings + membership | Removed Audience settings tab/page; email deliverability, disposable blocking and risky-mailbox flagging always run; own-workspace emails cannot join the waitlist; owner/team member auth auto-provisions community membership |
| 2026-11-05 | WaitBase routing | Scoped `AuthHostRedirect` to `/auth/*`; WaitBase `/home` no longer bounces via auth.waitimo.com to waitimo.com/home |
| 2026-11-05 | Verification | Typecheck and production build pass; full suite passes against a disposable local Postgres: 217/217, 0 skipped |
| 2026-11-05 | Featured votes | Fixed the insert/delete CTE snapshot so vote and unvote responses return the post-mutation count; added unvote/revote assertions |
| 2026-11-05 | Test repair | Updated stale Stack→WaitBase metadata and newsletter assertions; scoped public-board tests to Live workspaces; signed the broadcast click test URL; used a valid PNG fixture for the avatar upload |
| 2026-11-05 | Migration workflow | Verified `db:push` → `db:stamp-migrations -- --apply` → `db:migrate` is a clean no-op; replaying the legacy journal from `0000` is still unsupported |
| 2026-11-05 | WaitBase routes | Main-app URLs moved from `/stack/*` to `/devbase/*`; `/stack`, `/launchboard` and `/waitline` redirect; canonicals, sitemap, host metadata and preview fallbacks updated |
| 2026-11-05 | WaitBase logo | Replaced the extra-bold wordmark with a lighter Poppins Medium/SemiBold lockup for light and dark surfaces |
| 2026-11-05 | Schema race | Made the member email-index rebuild tolerate concurrent multi-process DDL; full suite is green again |

---

## Implementation log — 2026-11-04 (current session)

### Verified

- `npx tsc --noEmit` passes.
- Targeted pure tests: `html-inject.test.ts` + `site-metadata.test.ts` → 31 passed. The new Stack-host metadata test passes.
- `community-flow.test.ts` could not be run without a database. Do **not** use the shell `DATABASE_URL` for tests: it points at the production Neon branch. Create a disposable test database first.
- An earlier `npm test` attempt was aborted after 180 seconds. It may have written test fixtures to the production database before termination. Inspect for `auth-test-*`, `launch-*`, `waitlist-*` and similar rows before launch. Do not delete anything without confirming ownership.

### P0 fixes landed

**Deploy integrity — still blocked**

- Confirmed the working tree still has 60+ untracked files: `client/src/components/stack/*`, `client/src/lib/stack-*.ts`, `client/src/lib/i18n.ts`, `client/src/lib/live-translate.ts`, `server/routes/newsletter.ts`, Stack artwork, tenant artwork and `stack-demo/`.
- Local `main` is still behind `origin/main` by 3 commits.
- No commit/push was performed because release commits require explicit approval. This remains the first launch blocker.

**Community admission — code landed**

- `shared/community.ts`: new communities default to `allowWaitlistJoin: true`.
- `server/routes/waitlists.ts`: first launch now admits confirmed pending members unless approval is `manual`; later launches clear only the legacy `on_launch` queue.
- `shared/waitlist.ts`: pending copy now distinguishes legacy `on_launch`, `manual` review and closed-door `on_join`.
- `server/routes/waitlists.ts`: receipt email copy distinguishes the same three states.
- `client/src/pages/SubscribersPage.tsx`: added the Applications filter (`communityStatus=pending`), count, dot colour and query wiring.
- `client/src/pages/DocsPage.tsx`: admission copy matches the shipped behaviour and launch is pointed at `/workspaces/stage`. This copy still needs a follow-up: the lifecycle/FAQ still describe a community-editor Launch button that does not exist, while the detailed section says Go Live is the launch. Both must be rewritten once “Launch community” ships as the public/private control.

**Upload security — landed**

- Added `server/lib/uploads.ts`: magic-byte detection for PNG/JPEG/GIF/WebP/AVIF, dangerous-extension rejection, attachment metadata.
- Applied image validation to project logos, avatars, waitlist logos, community logos and featured launch images.
- Attachments now store `application/octet-stream` unless the bytes are a verified image.
- `server/routes/objects.ts`: non-image objects are served as `application/octet-stream` + `Content-Disposition: attachment` + `nosniff` + sandbox CSP.
- `server/routes/helpers.ts`: every multipart route shares a 25 MB/file, 50 MB/request cap, a file-count cap and an upload rate limit.

**Blob deletion — landed**

- `server/blob-storage.ts`: removed the legacy `/uploads/` local-disk branch, added `blobPathname()` and `deleteOwnedBlob()`.
- Avatar/project-logo deletion now requires the expected key prefix.
- `server/lib/project-logo.ts`: stored logos must live under `project-logos/`.
- `server/routes/remaining.ts`: rejects arbitrary `/api/objects/...` project logo values and only deletes owned avatar/logo keys on account deletion.
- `server/routes/member.ts`: member avatars use magic-byte validation and owned-prefix deletion.

**Confirmation security — landed**

- Replaying an already-confirmed token no longer mints a subscriber session, so the token stays a read-only receipt.
- `/verify` has a 5-attempt, 15-minute per-waitlist+email cap.
- `/confirm` has a 20-attempt, 15-minute per-waitlist+IP cap.
- 6-digit code UX is retained.

**Editor data loss — landed**

- `WaitlistEditorPage`: queued saves, `pagehide`/`visibilitychange` flush, detail-cache update after save, both list-key invalidations, and workspace-mismatch redirect.
- `CommunityEditorPage`: clears the draft on workspace change, refuses saves before `loadState === "ready"`, queues overlapping saves, and flushes on page hide.
- `FeedbackEditorPage`: page-hide/visibility flush.
- `SubscribersPage`: resets waitlist/selection/import state on workspace change and clamps the page after totals shrink.

**Seeded admin credential — code landed, ops pending**

- `migrations/0028_admin_singleton.sql`: seeds `admin_unusable` and no longer resets credentials on conflict.
- Added `migrations/0093_retire_seeded_admin_password.sql` + journal entry to retire the historical hash.
- Added `scripts/set-admin-password.ts` and `npm run admin:password`.
- Required before launch: apply migrations, then run `ADMIN_EMAIL=… ADMIN_PASSWORD=… npm run admin:password` against the correct database. Confirm no production admin still uses the old hash.

### P1 security fixes landed

- `PUT /api/me` and `/api/me/avatar` now use `safeUserPayload()`.
- Sensitive account/credential routes now use `requireSessionAuth`: profile update, avatar, account deletion, export, 2FA setup/enable/disable/verify, sessions, password change/reset/code/verify, link-password.
- `/api/auth/v2/login/2fa/status` is now `POST`; test updated.
- Password-reset emails use `getCanonicalPublicUrl()` and fail closed in production when `PUBLIC_URL` is unavailable.
- Subscriber detail and PATCH responses strip `confirmToken`, `confirmTokenExpiresAt`, `unsubscribeToken` and `ipAddress`.
- Project member list strips `inviteToken`/`inviteExpiry`.
- Reward codes/URLs are withheld until the reward gate is met.
- `listProjects()` now requires `projectMembers.status = "active"`.
- `safeNext()` rejects backslash escapes.
- CSV export escapes formula-leading `= + - @ tab CR` values in both server and client exports.
- Remaining: shared rate-limit/lockout store, trusted-proxy audit-IP handling, `.env.local` credential rotation. Broadcast clicks are HMAC-signed and custom domains are validated server-side.

### Missing UI / wiring landed

- Widget: removed `comingSoon`, added it to the community area nav, and added a load-error/retry state.
- Stage: added a failed auto-launch warning with a real “Retry launch” action. This retries the Go Live auto-launch; it is not the community public/private launch control.
- Create-waitlist success flow: “Open publish settings”/“Open waitlist” now land on the publish panel; the dead “Create launch” path is gone.
- Publish panel: added a public slug editor; Copy link is disabled until the waitlist is live.
- Welcome email: replaced the wrong “sending and receiving email” copy with waitlist next steps.
- Billing mail: `/support` → `/contact`; support inbox defaults to `hello@waitimo.com`.
- Contact page: removed the dead “Add Attachment” button and the fake “Live chat 9–6 EST” row.
- Team-seat claims removed from `llms.txt` and agent content; team-management UI remains deferred.

### Branding / UI consistency landed

- Stack theme colour is now `#D97757` in SEO injection; `#427AA1` removed from Stack head injection; tests updated.
- Stack manifest (`client/public/stack-site.webmanifest`) added; `applyStackChrome()` and `StackBranding` swap it, plus app name/title/theme.
- Stack ICO no longer uses `sizes="any"`.
- Old olive defaults replaced with Waitimo red in waitlist defaults/swatches, previews, widget fallback, boot splash and community group colours.
- Settings text fields no longer force `!bg-white`; Subprocessors uses `text-foreground`.
- Stack primary CTA no longer hardcodes black; Stack muted text contrast raised.
- Removed the duplicate Google Fonts `@import`; removed the global high-priority symbol preload; added intrinsic logo dimensions.
- ChatGPT plugin verification placeholder removed; stale Launchboard copy updated; zip regenerated.
- Remaining: legal-entity details, full terminology sweep, icon-set unification, design-primitive cleanup.

### SEO landed

- `shared/seo.ts`: host-aware `metaPathFor()`; Stack-host `/home`, `/browse`, `/top`, `/<id>` now resolve to Stack metadata instead of “Page Not Found”.
- WaitBase host canonical is main-path (`https://waitimo.com/devbase/...`); legacy `/stack/*` URLs are noindexed and canonicalised to `/devbase/*`.
- Legacy `/w/*` and `/c/*` are noindexed; Stack redirect aliases are noindexed.
- Tenant `TenantApp` now writes title, description, canonical, robots, OG/Twitter and WebPage JSON-LD, and noindexes auth/confirmation/unsubscribe/private/not-found states.
- Launch detail pages now update canonical/OG/Twitter/Product JSON-LD client-side; mock launches are noindexed.
- Public waitlist/community titles respect `hideBranding` and now update OG title/description.
- Remaining: dynamic sitemap, server-side draft/private index decisions, initial tenant HTML metadata, image compression.

### Data-loading landed

- Encrypted query cache is now restorable across reloads: the key is kept in `sessionStorage`, restore runs before render, and `resetSignedInCache()` removes persisted blobs.
- Home stats, Widget page and Changelog/Roadmap/Feedback editors now show an error + retry instead of an endless skeleton.
- `/unsubscribe` requires an explicit click.
- `/api/projects` 401 clears `/api/me` and redirects to sign-in instead of showing the zero-workspace state.
- Remaining: a few duplicate community query keys, a few direct `fetch` call sites without timeouts, server hot-path work.

---

## Implementation log — 2026-11-04 (continuation)

### P0 hardening finished

- **Uploads:** every multipart route now uses the shared guard in `server/routes/helpers.ts`: 25 MB per file, 50 MB per request, a file-count cap and a shared upload rate limit. Image magic-byte checks and attachment serving were already in place.
- **Confirmation:** `/confirm` now has a 20-attempt, 15-minute per-waitlist+IP cap in addition to the existing 5-attempt `/verify` cap. Replaying a confirmed token still returns the member receipt but never mints a session, so the token is read-only rather than a reusable login credential.
- **MCP credentials:** `server/mcp-auth.ts` now rejects API keys outside the MCP tool allowlist (`/api/projects`, `/api/waitlists`, subscriber list, featured choices and Stack launch writes). Account, billing, credential and session routes remain session-only.
- **2FA:** login challenges are bound to the browser session that created them. OTP verification, resend and status all reject a challenge id presented from another session; only the high-entropy email magic link may rebind a new browser.
- **Open redirects:** broadcast click targets are HMAC-signed at send time and verified before redirect; tampering with `url` is rejected. Waitlist/community config saves ignore client-supplied `customDomain` values, and stored domains are normalised as bare hostnames.
- **Seeded admin:** code-side retirement is complete; applying migrations and setting a fresh admin password are still release actions.

### UI / UX / reliability finished

- Collect navigation now includes Community, Feedback, Roadmap and Changelog alongside Stage and Waitlists.
- The four Feedback pipeline rows collapsed into one Feedback entry; statuses remain filters on the page.
- The mobile editor toolbar keeps the Publish label visible instead of hiding every label.
- The mobile menu now has dialog semantics, Escape-to-close, focus restoration, a focus trap, arrow-key navigation and body scroll lock.
- Global faint/success/warning contrast tokens were raised; colour swatches and the `TinyToggle` switch were enlarged.
- Roadmap and Changelog list pages now show error + retry states instead of an empty board.
- React Query reads, mutations and the community API client now time out (20 s reads, 30 s writes); member status/import mutations invalidate analytics.
- `/ai` now renders the same FAQs its FAQPage schema describes, and `llms.txt` points at the canonical `https://waitimo.com/devbase/home`.

### Verification (continuation)

- `npx tsc --noEmit` passes.
- `npm run build` passes (client, widget and server bundles).
- `public-url.test.ts`, `waitlist-config.test.ts` and `community-attachments.test.ts` cannot run without a database because their imports pull in `server/db.ts`.
- Pure suites pass: `html-inject`, `site-metadata`, `host-routing`, `agent-content`, `broadcasts` (DB test skipped).
- The full suite still must run against a disposable database, not the production `DATABASE_URL` in this shell.

---

## Implementation log — 2026-11-05 (audit correction + community launch)

### Community launch terminology, status and feature corrected

The audit previously marked “Add a real Launch community control and a retry path after a failed auto-launch” as done. That conflated two different things:

- **Go Live / Stage** — moves the workspace from Collect to Live, reframes the waitlist and awards founding badges.
- **Launch community** — the board’s public/private launch feature.

Previously the only launch path was the **Go Live auto-launch** (`client/src/pages/StagePage.tsx`, `client/src/pages/CommunityEditorPage.tsx`), and the launch endpoint forced `visibility: "public"`, `membersCanPost: true` and `allowWaitlistJoin: true` on first launch. `CommunityLaunchSection` was unused, and its copy said launch always made the board public to everyone.

Implemented:

- **Shared model:** `communityBoardAudience(config, launchedAt, stage)` in `shared/community.ts` returns `closed` (unlaunched), `private`, `waitlist` (public in Collect) or `public` (public in Live). `communityAllowsDirectSignup()` now takes optional launch/stage context and only opens direct signups for a Live public board.
- **Launch:** `/api/communities/mine/launch` accepts a validated `visibility` (`public` or `private`). First launch uses it and turns member posting on; re-launches preserve the stored config.
- **Public reads:** both community read routes and the custom-domain payload resolve the audience. `waitlist` boards require the workspace team, an approved member, or a confirmed waitlist subscriber (new `memberHasConfirmedWaitlistSignup()`), and pending applicants can read them. Only Live public boards are cacheable/public; everything else is `private, no-store` + `X-Robots-Tag: noindex`.
- **Widget:** content and community sign-in metadata are exposed only for a Live public board; Collect public and private boards stay out of the embed.
- **Member auth:** direct signup is open only when the audience is `public`; branding returns `audience` and `directSignupOpen`.
- **UI:** `CommunityLaunchSection` is back in the community editor and lets the owner pick Public or Private at launch, with copy that explains Collect vs Live. Project Settings Access copy follows the same model. Stage copy no longer says a public Collect board is open to everyone or that Go Live is the only launch.
- **Docs:** the lifecycle, FAQ, community launch section and launch checklist now describe the public/private launch and Collect/Live audience rules.
- **Tests:** `server/tests/community-audience.test.ts` covers the audience matrix and direct-signup gate.

Remaining verification: the DB-backed route tests still need a disposable database, and the full smoke test should confirm anonymous vs waitlist-subscriber access on a launched Collect board.

---

## Implementation log — 2026-11-05 (waitlist lifecycle + auth CSRF)

### Waitlists

- The public renderer no longer swaps the signup form for a “Get started” storefront when the workspace is Live. Waitlist signups, referral positions and confirmation flows stay available in both stages.
- Added the permanent `closed` status (`WAITLIST_STATUSES`). `waitlistSignupState()` returns `closed` before checking the plan cap, the public page renders a closed notice, and the subscribe endpoint rejects closed lists.
- The status API allows `closed` but rejects any later attempt to reopen a closed waitlist with `409 waitlist_closed`. Closing also stamps `publishedAt` so the closed page remains visible.
- The editor's Publish panel shows Live / Paused / Closed / Draft, hides the publish toggle when closed, and adds a permanent Close action with a confirmation modal.
- The waitlist list shows Live, Paused, Closed and Draft badges, exposes the page link for Live/Paused/Closed, and adds row-level delete with a confirmation modal.
- Updated Live-stage copy in Stage, Docs, the product model and graduation notes so they no longer claim signups stop or the waitlist becomes a “Get started” page.

### Auth CSRF

- Added `GET /api/csrf` as a safe bootstrap endpoint. The global fetch wrapper now fetches it before an unsafe request when `XSRF-TOKEN` is missing, then replays once after a stale-token 403.
- Logout and account deletion clear `XSRF-TOKEN` alongside the session cookie.

### Verification

- `npx tsc --noEmit` passes.
- Production build passes.
- Pure `waitlist-status` and `community-audience` tests pass; the DB-importing waitlist suite still needs a disposable database.

---

## Implementation log — 2026-11-05 (standalone auth host)

- `vite.auth.config.ts` now emits `_headers`/`robots.txt`, trims the font request to the two families actually used, and aliases the warm dashboard import so the auth bundle no longer ships HomePage.
- `client/src/auth/index.html` has a static boot state, accessible viewport, no inline scripts and a clear no-JS message.
- `AuthApp` sets a distinct title per auth route.
- Pages middleware now treats `auth.waitimo.com` as a dedicated host before tenant/app detection: it serves only auth routes/assets and a narrow API allowlist, redirects unknown pages to `waitimo.com`, returns 404 for owner APIs and missing asset hashes, and applies CSP/HSTS/frame/noindex/no-store headers.
- Localhost and Replit/Repl preview hosts are development hosts in `shared/host.ts`; `authUrl` no longer sends dev traffic to production auth.
- Added `waitimo-auth` to the deployment docs and connected the Pages project to GitHub with build `npm run build:auth`, output `dist/auth`; pushes to `main` now deploy it automatically.
- Deployed to production: `https://auth.waitimo.com` now serves the slim auth bundle with security headers, redirects `/` to `/auth/login`, sends `/pricing` to the app, 404s owner APIs, 404s missing asset hashes and returns 404 on `waitimo-auth.pages.dev`.
- Verified live: CSP/HSTS/frame/noindex/no-store headers, no wildcard CORS on auth HTML, auth-host API allowlist, `/api/config` CSRF bootstrap returns 401 (not CSRF 403) when the token header is supplied.
- Remaining: the API server must be deployed for `GET /api/csrf`; until then the client safely falls back to `/api/config` to mint the cookie.

## What still needs doing before launch

### Release blockers (must do)

1. **Stage and commit all intended files, including untracked Stack/tenant assets and `server/routes/newsletter.ts`; push `main`; verify a clean-clone build.**
2. **Apply migrations to the correct database** (`0093`–`0098`), then provision the admin password with `npm run admin:password`. For a database provisioned with `db:push`, run `npm run db:stamp-migrations -- --apply` first (after the `0075` data backfill); the legacy journal cannot be replayed from `0000`.
3. ~~**Create a disposable test database and run the full suite there.**~~ **Done 2026-11-05:** 228/228 pass on a disposable local Postgres with `db:push`, including the new MCP OAuth/PKCE tests. Never run tests against the shell `DATABASE_URL`.
4. **Inspect production for stray test fixtures** from the aborted `npm test` run.
5. **Rotate the `.env.local` Neon S3/Vercel credentials** and remove the file from any artifact.
6. **Smoke-test the core loop on staging:** signup → verify → onboarding → workspace → waitlist → publish → public signup → confirm → approve/invite → community → go live → live waitlist signup → pause → close → delete → post → billing → unsubscribe.
7. ~~**Verify the community launch model against a disposable database:** public/private launch control; public in Collect = waitlist subscribers, public in Live = everyone; private = approved members/team.~~ **Done 2026-11-05:** route-level tests pass in the full suite.
8. **Decide on remaining P1s:** role-gating for the other editors, shared rate limits/lockouts, dynamic sitemap, server-side draft/private indexing. Either fix or explicitly accept for launch.
9. **Deploy the new MCP worker and API, then verify connector OAuth.** The code is in place: `create_workspace`, discovery metadata, CIMD/PKCE authorization and the connector setup pages. Deploy `workers/mcp` with a Workers token (or the new `.github/workflows/deploy-mcp.yml`) and let Render deploy the API, then confirm `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` and a ChatGPT OAuth connection.

### Safe to defer, but remove/avoid the claim

- Team-management UI (server routes remain; no nav surface).
- Full waitlist-editor simplification.
- Onboarding progress/back and starter waitlist.
- Removing duplicate Access/Share/Danger Zone surfaces.
- Global design-token/icon cleanup.
- A few duplicate community query keys and direct `fetch` call sites without timeouts.
- Dynamic sitemap and server-side draft/private indexing.
- Legal-entity details (needs the registered company information).

### Test commands

```bash
# Safe static checks
npx tsc --noEmit

# Pure metadata/host/broadcast tests (no DB)
DATABASE_URL= NODE_ENV=test node --import tsx --test \
  server/tests/html-inject.test.ts server/tests/site-metadata.test.ts \
  server/tests/host-routing.test.ts server/tests/broadcasts.test.ts \
  server/tests/agent-content.test.ts server/tests/community-audience.test.ts \
  server/tests/waitlist-status.test.ts

# Full suite — ONLY with a disposable test database
DATABASE_URL=postgresql://…test… npm test
```

---

## Implementation log — 2026-11-05 (connector OAuth)

- Added `create_workspace` to the MCP server and allowed `POST /api/projects` for MCP API keys and OAuth tokens.
- Added ChatGPT OAuth discovery: protected-resource metadata on the MCP host and authorization-server metadata on waitimo.com.
- Added CIMD public clients and PKCE (`S256`), including the `iss` authorization response parameter and refresh-token support. Static `waitimo-chatgpt` clients still work when a secret is configured.
- Added migration `0098_mcp_oauth_pkce.sql` for the PKCE columns and an idempotent runtime schema guard.
- Added connector setup cards/logos for opencode, Mistral Vibe and Command Code, and updated the ChatGPT connection copy to the current custom-MCP flow.
- Verified the full suite against a disposable Postgres: 228/228 pass. The MCP worker bundles with `npm run mcp:deploy:dry`.
- Remaining release action: deploy the Worker and API, then complete a real ChatGPT OAuth connection.
