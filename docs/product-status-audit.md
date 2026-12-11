**Verdict:** Yes for a solo founder running the core **signup → waitlist → publish → confirm → community** loop. No for inviting a team, selling Basic/Business confidently, or running a structured beta programme yet. All literal nav/route targets resolve; the gaps are flow handoffs, incomplete features, and error/empty states.

## Broken now

- **Team invites lose the invitation after auth.** `InviteAccept` links to `/auth/login?redirect=…` but Login reads `next` (`InviteAccept.tsx:181`, `Login.tsx:49`). Sign-up stores `pendingInvite` that nothing reads (`InviteAccept.tsx:190`). Accepting also doesn’t refresh/select the joined workspace.
- **Mobile nav is effectively stuck open.** Selecting a tab navigates behind the drawer, but the drawer never closes and has no visible close button (`AppLayout.tsx:122`, `Sidebar.tsx:341`).
- **Signed-out deep links lose their destination.** `ProtectedRoute` redirects to `/auth/login` without `?next=` (`ProtectedRoute.tsx:31`).
- **Zero-workspace and API-failure states.** After deleting the last workspace, pages show infinite skeletons or misleading “No members yet” copy (`ProjectSettingsPage.tsx:151`, `HomePage.tsx:365`, `RewardsPage.tsx:188`). Failed `/api/me` also looks like a logout.
- **Paid-to-paid plan changes silently do nothing.** Server returns `{ok,message}`, client only handles `{switched}` (`remaining.ts:232`, `PricingSection.tsx:89`).
- **Account data export is unreachable.** `DataPage` exists but is absent from account nav/content (`Account.tsx:1096`, `:710`, `:1263`).
- **Team management is hidden.** `/team/manage` has no nav item, and the invite-to-project popup can never be opened (`Sidebar.tsx:193`, `AppLayout.tsx:228`).
- **Role mismatches:** admins see editable workspace settings the server rejects (`ProjectSettingsPage.tsx:291` vs `remaining.ts:615`); viewers/editors can attempt stage/launch controls restricted to owner/admin.

## Half-built or contradictory

- **Public feedback/voting loop is missing.** Likes and roadmap/changelog comments are local-only; there is no vote endpoint. Feedback is an owner-only pipeline despite pricing/docs promising a public feedback board (`CommunityPage.tsx:3626`, `:1735`).
- **Widget is built but disabled.** The route/page works, yet sidebar entries say “Soon” and refuse navigation (`Sidebar.tsx:107`, `:248`); docs tell users to open it.
- **Plan promises aren’t enforced.** Only waitlists, custom domains and branding removal are checked (`waitlists.ts:863`, `custom-domains.ts:345`). Groups, attachments, member posting, analytics/CSV and editable email templates are effectively free; `apiAccess` is sold with no public API; `enterprise` is accepted but falls back to Free limits.
- **Community analytics/activity are orphaned placeholders** with no nav entry and partly hardcoded data (`CommunityAnalyticsPage.tsx:8`, `CommunityActivityPage.tsx:4`).
- **Graduation is partial.** It flips phase/stage and writes a changelog entry, but not the promised subscriber conversion, announcement or member email ceremony (`docs/graduation.md` G2/G3).
- **Announcements are retired** (kept empty in public payloads) while schemas/demo data remain. The old TODO still lists them as remaining.
- **Marketing placeholders:** `/blog` is ComingSoon, the public roadmap is a stale hardcoded list, and docs have drifted.

## What is genuinely usable

Signup/login/Google/2FA, onboarding, workspace switching, waitlist creation/editing/publishing, public signup, double opt-in, referrals, subscriber management + CSV, community/groups/feed/comments, custom domains, broadcasts, billing checkout, and member sign-in are real and DB-backed.

**Biggest next steps:** fix invites, mobile nav and deep-link redirects; add explicit no-workspace/error states; wire the widget/export/team surfaces; decide whether public voting and the beta portal are in scope; then enforce the plan matrix. Also update `TODO.md` — its last progress log is 30 Sep and ~384 commits are missing from it.
