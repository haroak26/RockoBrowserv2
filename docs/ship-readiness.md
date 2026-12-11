# Waitimo ship readiness

**Date:** 2026-11-13  
**Question:** How far is Waitimo from being able to ship to real users?  
**Assumption:** "feao users" is read as "real users" — no "feao" reference exists in the repo.

## Short answer

Feature-wise the product is essentially there. Launch-wise it is roughly **1–2 weeks of focused work plus release ops**.

Waitimo 2.0 Phases 0–4 are shipped and signed off (`docs/waitimo-2.0-progress.md`). The core loop — waitlist signup → confirmed member → feedback → vote → status → release → notification — works end to end in code, and `npm run check` / `npm run build` pass. What remains is not new product surface; it is docs/pricing truth, the Phase 5 migration and launch programme, and the outstanding release actions from the launch audit.

## Remaining build work

1. **Finish P4.5 docs and P4.6 pricing truth** (days)
   - Full `DocsPage.tsx` rewrite for the 2.0 model.
   - Every plan claim must map to a server-enforced limit; annual billing and Enterprise removal remain.
   - Acceptance: pricing page and server limits agree, with no dead claims.
   - Source: `docs/waitimo-2.0-progress.md:789-800`.
2. **Phase 5 — migration and launch** (plan estimate: 1–2 weeks), not started
   - P5.1 Production backfill (rehearsed script, count/identity verification, old tables read-only for rollback).
   - P5.2 Redirects and SEO for `/w/:slug`, `/c/:slug`, `/community/*`, legacy app/release URLs; canonical/sitemap/agent content.
   - P5.3 Full QA of the end-to-end loop on a fresh workspace, mobile, keyboard, error and empty states.
   - P5.4 Load test with budget verification.
   - P5.5 Monitoring and rollback rehearsal (Sentry alerts, queue backlog, email bounce/complaint, slow queries).
   - P5.6 Staged rollout: internal → small cohort → all users.
   - Source: `docs/waitimo-2.0-progress.md:805-849`, `docs/waitimo-2.0-plan.md:482-498`.

## Release blockers (ops, not features)

From `docs/launch-readiness-audit.md:510`:

- Apply migrations `0093`+ to the correct database, then provision a fresh admin password with `npm run admin:password`.
- Rotate the `.env.local` Neon S3/Vercel credentials and keep that file out of any artifact.
- Inspect production for stray test fixtures from the aborted `npm test` run.
- Smoke-test the core loop on staging.
- Deploy the MCP worker and API, then verify connector OAuth.
- Decide or explicitly accept the remaining P1s: role-gating for other editors, shared rate limits/lockouts, dynamic sitemap, server-side draft/private indexing.

## Release-integrity risks

- `docs/waitimo-2.0-progress.md` requires branch `two`, but the checkout is on `main`.
- `main` is **63 commits ahead / 6 behind** `origin/main`, with one uncommitted file (`client/src/components/community/CommunityPage.tsx`).
- This divergence must be reconciled and a clean-clone build verified before any release build.

## Verdict

| Area | Status |
|---|---|
| Core product loop | Ready |
| Docs and pricing truth | Partial — days |
| Phase 5 migration/launch | Not started — 1–2 weeks |
| Release ops checklist | Open |
| Repository/release state | Needs reconciliation |

**Bottom line:** not blocked by missing features; blocked by the Phase 5 migration and launch work plus the release checklist. Estimate **~2 weeks**, contingent on clearing the ops blockers and reconciling the repo state.
