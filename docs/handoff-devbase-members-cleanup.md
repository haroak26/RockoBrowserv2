# Handoff — WaitBase naming, members rename, DB cleanup

**Status:** Work paused mid-task for a fresh agent session.  
**Last update:** 2026-11-05  
**IMPORTANT:** The working tree now expects `members` / `member_accounts` / `member_id`, but production still uses `waitlist_subscribers` / `subscriber_accounts` / `subscriber_id`. Do **not** restart or deploy the current code until migration `0096` is applied. The production database has not been modified by this session.

This handoff includes the in-progress database work: the schema/code rename and migration `0096` are in section 3, and the production DB audit, migration-history gaps and constraint drift are in section 6.

---

## 1. What the user asked for

1. Waitimo's main-app WaitBase routes must stop using the old `/stack` paths.
2. The WaitBase logo wordmark is too bold; use a lighter lockup.
3. Database and object-storage naming should use **members**, not **subscribers**.
4. WaitBase launch images should live under a **devbase** object-storage prefix, not `featured-launch-images`.
5. Make sure the database is up to date and clean: correct tables, no dead tables or columns.
6. Remove remaining product references to **Stack** and use **WaitBase**, but keep the community **Stack/Stacks** feature (community post topics) unchanged.

---

## 2. Completed and verified

### 2.1 WaitBase routes moved from `/stack/*` to `/devbase/*`

Completed and verified in the browser against the local preview server:

- Main-app routes now live at `/devbase/*`.
- `/stack`, `/stack/*`, `/launchboard`, `/launchboard/*`, `/waitline`, `/waitline/*` redirect to the matching `/devbase/*` path.
- `/devbase/home`, `/devbase/browse`, `/devbase/top`, `/devbase/newsletter`, `/devbase/search`, `/devbase/maker/:username`, `/devbase/:id` all render correctly.
- Standalone host `devbase.waitimo.com` continues to use top-level paths (`/home`, `/browse`, etc.).
- Canonicals, SEO metadata, `sitemap.xml`, route preloading, favicon/theme detection and the loading fallback were updated for `/devbase`.
- Page-not-found issue was caused by the preview server running stale server-side SEO code; it was restarted and verified.

Key files:

- `client/src/App.tsx`
- `client/src/lib/stack-url.ts`
- `client/src/lib/auth-hosts.ts`
- `client/src/lib/route-preload.ts`
- `client/src/lib/stack-theme.ts`
- `client/src/components/SeoManager.tsx`
- `client/src/components/stack/StackBranding.tsx`
- `client/src/pages/LaunchDetails.tsx`
- `shared/seo.ts`
- `shared/seo-html.ts`
- `server/routes/google-auth.ts`
- `client/public/sitemap.xml`
- `server/tests/html-inject.test.ts`

### 2.2 Lighter WaitBase logo

The old extra-bold wordmark images were replaced with a lighter Poppins Medium wordmark and a Poppins SemiBold “BY WAITIMO” line, at the same 1200×255 dimensions:

- `client/public/StackLogoFull.png` / `.webp`
- `client/public/StackLogoFullWhite.png` / `.webp`
- `client/tenant/public/StackLogoFull.png` / `.webp`
- `client/tenant/public/StackLogoFullWhite.png` / `.webp`
- `StackWordmark.tsx` now requests `?v=2` to avoid stale browser caches.
- Auth-layout brand text was reduced from `font-semibold` to `font-medium`.

Key files:

- `client/src/components/stack/StackWordmark.tsx`
- `client/src/components/auth/AuthBrandPanel.tsx`
- `client/src/components/auth/AuthLayout.tsx`

### 2.3 Earlier fixes verified in this session

- Fixed featured launch vote/unvote counts (CTE snapshot bug in `server/routes/featured.ts`); added unvote/revote assertions.
- Fixed the `auth-hosts.ts` TypeScript error.
- Fixed the concurrent member email-index DDL race in `server/lib/member/schema.ts`.
- Updated stale WaitBase metadata/newsletter/audience/broadcast/avatar tests.
- Before the DB rename work, verified:
  - `npx tsc --noEmit` passed.
  - `npm run build` passed.
  - Full test suite passed: **217/217**, zero skipped, against a disposable local Postgres with `db:push`.

---

## 3. Partially done — database rename to members

### 3.1 Code and schema renamed, but not yet typechecked/tested

The following SQL-facing names were changed while keeping TypeScript identifiers unchanged:

| Old DB name | New DB name |
|---|---|
| `waitlist_subscribers` | `members` |
| `subscriber_accounts` | `member_accounts` |
| `*.subscriber_id` | `*.member_id` |
| `broadcast_recipients_subscriber_idx` | `broadcast_recipients_member_idx` |
| `community_*_post_subscriber_idx` | `community_*_post_member_idx` |
| `waitlist_subscribers_*` indexes | `members_*` indexes |
| `subscriber_accounts_*` indexes/constraints | `member_accounts_*` |

Columns renamed in:

- `broadcast_recipients`
- `community_group_post_likes`
- `community_posts`
- `community_post_likes`
- `community_post_comments`

Files updated:

- `shared/schema.ts`
- `server/lib/waitlist/schema.ts`
- `server/lib/member/schema.ts`
- `server/lib/community/schema.ts`
- `server/lib/audience/schema.ts`
- `server/lib/broadcast/schema.ts`
- `server/lib/project/schema.ts`
- `server/routes/communities.ts`
- `server/routes/waitlists.ts`
- `server/routes/featured.ts`

TypeScript export names such as `waitlistSubscribers`, `subscriberAccounts` and `subscriberId` were deliberately **not** renamed to keep the diff manageable.

### 3.2 Migration `0096` written and tested on a local old-schema copy

New files:

- `migrations/0096_members_and_devbase_launch_images.sql`
- `migrations/meta/_journal.json` has a new 0096 entry (`when` 1792700000000, idx 92).

Migration 0096:

- Renames the two tables.
- Renames the `subscriber_id` columns to `member_id`.
- Renames the related indexes and constraints.
- Adds the missing `users_account_kind_check`, `users_devbase_newsletter_frequency_check`, and `devbase_newsletter_subscribers_frequency_check` constraints if absent.
- Is idempotent: it was run twice on a disposable local database created from an old-name schema and both runs succeeded.

**Migration 0096 was NOT applied to the production database.**

### 3.3 Why applying it needs care

The currently running preview server was started **before** the schema rename and is still using the old code against the old production table names. The deployed site may also still be running old code.

If `0096` is applied before the new code is deployed, the live/old app will break because it still queries `waitlist_subscribers` / `subscriber_accounts`.

Recommended sequence:

1. Run a disposable-database verification of the new code:
   ```bash
   createdb -h helium -U postgres waitimo_verify
   DATABASE_URL="postgresql://postgres:<pw>@helium:5432/waitimo_verify" npm run db:push
   DATABASE_URL="postgresql://postgres:<pw>@helium:5432/waitimo_verify" NODE_ENV=test npm test
   npx tsc --noEmit
   npm run build
   ```
2. Commit/deploy the new code and migration together.
3. Apply the migration in a maintenance window:
   ```bash
   npm run db:migrate
   ```
   or apply `0096` directly with `psql` and then stamp/record it.
4. Restart the preview/production server.
5. Verify old-name objects are gone:
   ```sql
   SELECT to_regclass('public.members'), to_regclass('public.member_accounts');
   SELECT table_name, column_name
   FROM information_schema.columns
   WHERE table_schema = 'public' AND column_name IN ('subscriber_id', 'member_id');
   ```

**Rollback/prerequisite:** take a Neon snapshot or verify PITR before applying `0096`.

---

## 4. Partially done — object storage naming

### 4.1 Code changed

`server/routes/featured.ts` now writes WaitBase launch images under:

```
devbase/launch-images/<user-id>/<timestamp>-<random>.<ext>
```

The old prefix was:

```
featured-launch-images/<user-id>/...
```

**Existing objects have not been migrated.** Production currently has one featured launch with four images under the old prefix. The old URLs still work, so this is not breaking, but it is not clean yet.

Example production URLs (from `featured_launches.image_urls`):

```
/api/objects/featured-launch-images/f1f86f0a-a4e6-418b-bf0c-8a68763b8dfa/1793709937595-f65cc83c.jpg
... etc (4 files)
```

### 4.2 Remaining work

1. Copy each old object to `devbase/launch-images/...` using S3 `CopyObject` (or `GetObject` + `PutObject`).
2. Update `featured_launches.image_urls` to the new URLs.
3. Delete the old objects.
4. Optionally add a reusable script under `scripts/` with `--dry-run` / `--apply`.

Object-storage listing returned `AccessDenied` with the current credentials, so do not rely on `ListObjectsV2`. Use the exact URLs already stored in the database.

Member avatars already use `avatars/members/...`; no subscriber-prefixed object path exists in the code.

---

## 5. Not started — remove product “Stack” wording

No terminology sweep was done. The user wants product references changed to **WaitBase**, while the community **Stack/Stacks** feature must remain unchanged.

Important distinction:

- Rename: product name “Stack”, “Stack host”, “Stack feed”, “Stack launch”, “Stack newsletter”, `waitimo://stack`, `stack:theme`, `stack:language`, component/lib filenames if desired.
- Keep: community stacks/topics (`stack` chip, “All stacks”, “Trending stacks”, “Choose a stack”, `community` Stack editor, `STACK_COLORS`, etc.).

Likely places to review:

- `client/src/components/account/McpSettingsPage.tsx` — “get_stack”, “list_stack_choices”, “waitimo://stack”.
- `shared/agent-content.ts` — `waitimo://stack`.
- `workers/mcp/index.ts` — MCP tool/resource names.
- `docs/` and `replit.md` — old Stack language.
- `client/src/pages/DocsPage.tsx`.
- UI strings mentioning Stack/Stack host/Stack feed.
- Internal filenames `Stack*.tsx`, `stack-url.ts`, `stack-theme.ts`, `stack-mock*`, `StackBranding`, etc. Optional but user said “any Stack references”.

Do **not** rename the community stack feature labels or the community topic schema (`tag`, `tagColors`, `config.tags`, etc.).

---

## 6. Database audit results

Read-only audit against the production Neon database:

- Current schema has **47 tables**.
- Production has **48 tables**: the same 47 plus `data_repairs`, which is a used runtime schema-guard table.
- Column comparison against `shared/schema.ts`:
  - Production-only columns: only `data_repairs.key`, `data_repairs.applied_at`.
  - Schema-only columns: none.
- No dead tables or dead columns were found relative to the current application schema.
- Old Cortardo tables (`agent_runs`, `design_patterns`, `branches`, `code_nodes`, `code_edges`, etc.) are already absent.

### Migration history is not up to date

Production `drizzle.__drizzle_migrations`:

- 86 rows
- Latest applied timestamp: `1792570000000`

The journal expects these later migrations:

- `0092_featured_launch_engagement` — `1792580000000`
- `0093_retire_seeded_admin_password` — `1792590000000`
- `0094_devbase_account_kind` — `1792600000000`
- `0095_signup_abuse_and_devbase_newsletter` — `1792610000000`
- `0096_members_and_devbase_launch_images` — `1792700000000` (new, unapplied)

Schema from 0092–0095 is already present in production, but two check constraints are missing:

- `users_devbase_newsletter_frequency_check`
- `devbase_newsletter_subscribers_frequency_check`

`users_account_kind_check` exists. `platform_admin` is empty, so 0093’s admin-password retirement affects no rows.

`scripts/stamp-migrations.ts` dry-run on production reported it would stamp **0092–0095**. Do not stamp blindly: 0096 has not been applied yet, and stamping would skip its table renames. The safer path is to apply the real migrations/deploy together as described in section 3.3.

---

## 7. Current environment / safety notes

- The shell `DATABASE_URL` points at the **production Neon database**.
- Never run `npm test`, `npm run db:push`, `npm run db:migrate`, or scripts against that URL without explicitly intending a production change.
- Use a disposable local Postgres for verification. Local `helium:5432` databases were cleaned up after use.
- The preview server is currently running with **pre-rename code** and the old production schema. Do not restart it after deploying the renamed code unless migration 0096 has been applied.
- Nothing was committed or pushed. The working tree contains many pre-existing uncommitted changes plus the changes listed here.

---

## 8. Suggested next-session checklist

- [ ] Run `npx tsc --noEmit` and fix any rename fallout.
- [ ] Create a fresh disposable DB, run `db:push`, then the full suite.
- [ ] Verify the new schema has `members` / `member_accounts` / `member_id` and no old names.
- [ ] Review `migrations/0096_members_and_devbase_launch_images.sql` against the final schema.
- [ ] Decide deployment order and apply 0092–0096 with a maintenance window.
- [ ] Migrate existing featured launch object-storage keys to `devbase/launch-images/`.
- [ ] Do the product Stack → WaitBase terminology sweep without touching community stacks.
- [ ] Update `docs/seo-fixes.md`, `docs/launch-readiness-audit.md`, `replit.md` and `TODO.md` for the new route/table naming.
- [ ] Re-run the full test suite and build after all changes.
- [ ] Commit/push only with explicit approval.
