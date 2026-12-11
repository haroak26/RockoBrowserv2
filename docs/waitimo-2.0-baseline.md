# Waitimo 2.0 — Performance Baseline

> **Captured:** 2026-11-07 (Phase 0, P0.2)
> **Branch:** `two`
> **Source:** production build in `dist/` from Stage M plus static code inspection.
> **Purpose:** the before-picture for Phase 3. Every number here should be re-measured after the performance work and recorded side by side.

---

## 1. Build output

Measured from `dist/` with `gzip -c | wc -c` (no Brotli). The client entry is taken from `dist/public/index.html`; other chunks are the largest emitted assets.

| Asset | Raw | Gzip | Plan target |
|---|---:|---:|---:|
| `assets/index-7-Fy-MF9.js` (initial app entry) | 924,975 B | **276,184 B (270 KB)** | < 180 KB gzip |
| `assets/index-*.css` (single stylesheet) | 141,582 B | **25,220 B (24.6 KB)** | — |
| `assets/CommunityPage-*.js` | 122,220 B | **32,289 B (31.5 KB)** | — |
| `assets/AreaChart-*.js` (largest async chunk) | 383,908 B | **105,712 B (103 KB)** | — |
| `widget.js` (standalone deployed widget) | 593,121 B | **164,986 B (161 KB)** | — |
| `server/index.cjs` (server bundle) | 2,779,544 B | **791,249 B (773 KB)** | — |

The initial entry alone is ~1.5x the Phase 3 budget. `AreaChart` is eagerly reachable from app pages and is nearly 40% of the entry size. `CommunityPage` is only 31.5 KB gzip despite being 4,940 lines because most of its weight is already in the shared entry.

**Post-P0.3 note:** adding the Sentry browser SDK moved the entry to **279,680 B gzip (273 KB)**. Re-measure from the Phase 0 build when Phase 3 starts; the number above remains the pre-instrumentation baseline.

**Post-Phase-1 note:** the persistent shell, lazy-route redirects and schema split reduced the entry to **251,572 B gzip (~246 KB)** and moved the shared schema into a 23.2 KB gzip chunk. This is still above the Phase 3 target; re-measure from the Phase 1 build.

### Fonts

`client/index.html` requests **10 Google font families in one CSS request**:

`Inter`, `Instrument Serif`, `Space Grotesk`, `DM Sans`, `Plus Jakarta Sans`, `Manrope`, `Sora`, `Playfair Display`, `Fraunces`, `JetBrains Mono`.

The plan budget is **one variable font**.

---

## 2. Server cold start

| Item | Count | Notes |
|---|---:|---|
| Boot schema guards in `server/routes.ts` | **16** | `ensureProjectBrandSchema`, `ensureProjectRewardsSchema`, `ensureProjectStageSchema`, `ensureWaitlistSchema`, `ensureMemberSchema`, `ensureProjectFirstMemberSchema`, `ensureNotificationsSchema`, `ensureWidgetSchema`, `ensureUserSessionVersionSchema`, `ensureUsernameChangeSchema`, `ensureAccountKindSchema`, `ensureNewsletterAccountSchema`, `ensureAbuseSchema`, `ensureAudienceSchema`, `ensureBroadcastSchema`, `ensureFeaturedSchema` |
| Additional startup schema work | 2 | `ensureCommunitySchema()` warm-up in `server/index.ts`; `pruneOrphanedProjects()` cleanup |
| Request-time DDL paths | all of the above | Every guard runs on boot and several re-run inside route handlers via `ensure*Schema()` |
| `db.execute()` call sites | **239** | `grep -rn "db.execute" server --include=*.ts`; plan estimated 218, actual is higher |
| Timed startup cleanups | 1 | Account-deletion hold sweep every 6 hours |
| Session table creation | 1 | `connect-pg-simple` with `createTableIfMissing: true` |

**Baseline:** the process performs schema DDL before it can serve traffic. Cold start cannot meet < 5s until these become deploy-time migrations (P3.1).

---

## 3. Public community page

**Cache-miss query count: 14.**

Path: `getPublicCommunityPayload()` -> `buildPublicCommunityBody()` in `server/routes/communities.ts`.

Breakdown:

| # | Query | Source |
|---:|---|---|
| 1 | community + project join by workspace slug and community slug | `getPublicCommunityPayload` |
| 2 | project logo | `resolveProjectLogo` |
| 3 | project slug/stage/graduatedAt/hideBranding | `buildPublicCommunityBody` |
| 4 | referral counts (`db.execute`) | `communityReferralCounts` |
| 5 | waitlist member/pending counts | `communityMemberStats` |
| 6 | direct member count | `communityMemberStats` |
| 7 | public member wall from waitlists | `communityPublicMembers` |
| 8 | direct member wall | `communityPublicMembers` |
| 9 | referral leaderboard | `communityLeaderboard` |
| 10 | published changelog entries | `buildPublicCommunityBody` |
| 11 | roadmap items | `buildPublicCommunityBody` |
| 12 | community posts | `buildPublicCommunityBody` |
| 13 | plan lookup for branding | `planForProject` |
| 14 | comment counts for posts | `buildPublicCommunityBody` |

Data-dependent exceptions: the leaderboard query is skipped when there are no confirmed referrals, so a cold board with no referrals runs **13**.

### Cache

- In-process `Map`, TTL **30s** per community slug (`PUBLIC_COMMUNITY_TTL_MS`).
- No single-flight: concurrent misses can each run the full 14 queries.
- Edge cache header is `public, s-maxage=30, stale-while-revalidate=120`, but the global CSRF middleware mints a token and sets `Set-Cookie` on every request, which typically defeats shared caching.
- `functions/_lib/proxy.ts` interaction has not been verified.

---

## 4. App shell and routing

| Item | Baseline |
|---|---|
| Route declarations in `client/src/App.tsx` | **104** |
| App shell mounting | `DesignAppLayout` wraps every dashboard route; `AppLayout` mounts per route |
| Shell remount on navigation | **Yes.** Sidebar, header, and layout state are recreated on every route change |
| Editor workarounds | Module-scope `ChangelogEditorRoute`, `RoadmapEditorRoute`, `FeedbackEditorRoute` and optional-param routes exist only to survive shell remounts |
| Page skeletons | `PageSkeleton` and variants render `PageSpinner`; no page-shaped skeletons |
| Loading grace | `RouteFallback` chooses marketing vs app skeleton, then still shows a spinner |
| `CommunityPage.tsx` | **4,940 lines**, single component |

### Client data behaviour

- `restoreEncryptedCacheOnBoot()` is awaited **before** `createRoot(...).render(...)` in `client/src/main.tsx`; first paint waits on cache restore.
- `AppDataPrefetch` starts `/api/projects` during boot for app routes.
- `RoutePrefetcher` and hover prefetching are always on; there is no intent-only policy.
- No vendor chunk split is configured; the entry imports marketing, auth, app shell and chart code together.

---

## 5. Design-system debt

| Item | Baseline |
|---|---|
| Arbitrary font sizes in `client/src/index.css` | 4 distinct raw `px` sizes in CSS plus utility soup across TSX (plan audit: 1,936 arbitrary sizes) |
| Border radii in `client/src/index.css` | 4 distinct raw radius values in CSS (plan audit: 385 arbitrary radii across the app) |
| `rounded-[...]` in `CommunityPage.tsx` | 24 arbitrary radius utilities |
| Font families in app CSS | Inter (sans), Instrument Serif (display), SF Mono/Menlo, `--font-mono`; plus 10 families loaded from Google |
| Icon sets | Hugeicons (shell/nav) + Lucide (marketing/utility) — intentional |
| Skeleton system | Spinner only (`PageSpinner`); `SettingsPanelSkeleton`, `KanbanSkeleton`, `ArticleEditorSkeleton` all delegate to it |
| Mobile targets | Not measured; audit found sub-44px controls |

---

## 6. Error visibility

| Item | Baseline |
|---|---|
| Server error reporting | `console.error` only |
| Request IDs | none |
| Structured request logs | plain-text `log()` in `server/index.ts` with method/path/status/duration |
| Slow-query logging | none |
| Client error reporting | React `ErrorBoundary`; no external reporter |
| Health endpoint | `/api/health` returns `{ status, db }`; no schema version |

P0.3 addresses this section and must not regress the "no secrets, emails, tokens or bodies in logs" rule.

---

## 7. Baseline vs Phase 3 budgets

| Area | Baseline | Phase 3 target | Met? |
|---|---|---|---|
| Cold start | 16 boot guards + 239 `db.execute` sites, DDL before serving | < 5s, deploy-time migrations | No |
| Public board cache miss | 14 queries | <= 6 queries, edge hit > 90% | No |
| Initial JS | 276 KB gzip | < 180 KB gzip | No |
| Route transition | full shell remount | persistent shell, < 50ms | No |
| Public LCP | SPA; not measured | < 1.2s | Unknown |
| App LCP | not measured | < 1.5s | Unknown |
| INP | not measured | < 100ms | Unknown |
| API p95 | not measured | < 200ms | Unknown |
| Fonts | 10 families in one request | 1 variable font | No |
| Errors | `console.error` | Sentry + request IDs | No (P0.3) |

---

## 8. How to re-measure after Phase 3

1. `npm run build`, then:
   ```bash
   grep -o 'src="[^"]*"' dist/public/index.html
   gzip -c dist/public/assets/<entry>.js | wc -c
   gzip -c dist/public/widget.js | wc -c
   ```
2. Count boot guards: `grep -n "await ensure" server/routes.ts`.
3. Count `db.execute` sites: `grep -rn "db.execute" server --include=*.ts | wc -l`.
4. Query count: instrument `buildPublicCommunityBody` with a counter in a disposable environment, or run with `pg_stat_statements` against a seeded fixture.
5. Runtime budgets: Lighthouse on `/` and a deployed waitlist page, plus server timing on `/api/health` and the public payload.
6. Record every new number in this file under a new "After Phase 3" section; do not delete the baseline.

---

## 9. After Phase 3 (2026-11-07)

Measured on branch `two` after P3.1–P3.8. Local disposable Postgres; no production
Lighthouse run was possible from this environment.

| Area | Baseline | After Phase 3 | Target | Met? |
|---|---:|---:|---:|---|
| Initial JS entry | 276 KB gzip (279.7 after Sentry, 251.6 after Phase 1) | **165.9 KB gzip** | < 180 KB | Yes |
| Single stylesheet | 25.2 KB gzip | 25.5 KB gzip | — | — |
| Widget embed | 165.0 KB gzip | 165.3 KB gzip | — | — |
| Server bundle | 791 KB gzip | 805 KB gzip | — | — |
| Cold start to `/api/health` | 16 boot guards + DDL before listen | **3.06 s first run, 0.76 s warm** | < 5 s | Yes (local) |
| Boot DDL | 16 guards + request-time `ensure*Schema` | **0 DDL statements in production boot** | none | Yes |
| Public board cache miss | 14 queries, no single-flight, cookie defeated edge | Single-flight + 30 s public payloads; public GETs set no cookies | ≤ 6 queries, edge > 90% | Partial: query count not re-instrumented; cookie blocker removed |
| API p95 (`/api/health`, local, 100 requests) | unknown | **5.9 ms** (p50 3.8 ms, p99 15.0 ms) | < 200 ms | Yes (local) |
| Fonts | 10 families in one request | Inter only | 1 variable font | Yes |
| Route transition | full shell remount | persistent shell (Phase 1) | < 50 ms | Requires browser measurement |
| Public LCP / app LCP / INP | unknown | not measurable locally | 1.2 s / 1.5 s / 100 ms | Pending staging |
| Error visibility | `console.error` | Sentry + request IDs (Phase 0) | Sentry + IDs | Yes |

### What changed

- Production boots only after `schema_versions` matches `EXPECTED_SCHEMA_VERSION`; runtime schema guards are dev/test only.
- Added the Phase 3 indexes (tokens, Stripe IDs, membership, lower-email joins, feedback visibility).
- Added keyset cursors to the public board, owner inbox, comments and members; legacy vote/post ID lists are capped.
- Public board/roadmap/releases return cacheable headers for anonymous visitors and `private, no-store` for signed-in members; the API and Pages edge both cache the anonymous payload. Public API GETs no longer mint CSRF cookies.
- Durable `jobs` worker with `SKIP LOCKED` claims, retries, dead-letter status and stale-lock recovery. Feedback/release emails now enqueue instead of sending inline.
- `statement_timeout` on the app pool (15 s) and a separate session pool (10 s); production rate-limit counters live in Postgres.
- Landing, auth screens and marketing are lazy; the encrypted cache restore no longer blocks first paint; hashed assets are immutable.

### Still to measure in staging

- Public payload query count after single-flight/cache (target ≤ 6).
- Public and app LCP, INP, and edge cache hit rate.
- Neon cold start (local numbers exclude network latency).
