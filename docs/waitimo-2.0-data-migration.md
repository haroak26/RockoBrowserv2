# Waitimo 2.0 — Member and Feedback Data Migration

> **Status:** Phase 0 design (P0.4). Reviewed alongside the dry run in `scripts/backfill-workspace-members.ts`.
> **Source of truth for the product model:** `docs/waitimo-2.0-plan.md` sections 4, 7 and 11.
> **Baseline:** `docs/waitimo-2.0-baseline.md`.
> **Rule:** old tables stay in place and writable until every read path has moved and the 30-day rollback window has passed.

---

## 1. Principles

1. **Add, dual-write, backfill, switch reads, then retire.** No table is dropped before the switch is proven.
2. **One member per normalized email per workspace.** The same email in two workspaces is two members by design.
3. **One feedback object.** `community_posts` is the public source; `community_feedback_items` is a triage mirror that is merged into the post's feedback item, never duplicated.
4. **Roadmap becomes a status view.** There is no roadmap table in the final model. Legacy roadmap items that have no feedback row are migrated as owner-authored feedback items.
5. **Releases are the changelog.** Legacy changelog rows become releases.
6. **Idempotent by legacy id.** Every migrated row keeps a unique `legacy_*_id` so a batch can be re-run without duplicating data.
7. **PII is minimized.** Migration reports contain counts and ids, never emails, names, bodies or tokens.
8. **Nothing runs against production without an explicit disposable URL.** The backfill script reads `V2_BACKFILL_DATABASE_URL`, not `DATABASE_URL`.

---

## 2. Target tables

All ids are `uuid` with `gen_random_uuid()`. Timestamps are `timestamptz`. The full DDL is in section 10.

| Table | Purpose | Key constraints |
|---|---|---|
| `workspace_members` | One identity per normalized email per workspace | unique `(workspace_id, email)` where `deleted_at is null` |
| `waitlist_entries` | Waitlist membership linked to a member | unique `(waitlist_id, workspace_member_id)`, unique `referral_code`, unique `legacy_member_id` |
| `member_accounts.workspace_member_id` | Login linked to the member identity | one login per member per workspace |
| `feedback_topics` | Replaces free-text tags / "Stacks" | unique `(workspace_id, slug)` |
| `feedback_items` | The single feedback object | unique legacy ids; indexes on workspace/status/created |
| `feedback_votes` | One vote per member per item | partial unique indexes for member and product user |
| `feedback_comments` | Threaded comments | index `(feedback_id, created_at)`, `parent_id` |
| `releases` | Changelog entry | unique `legacy_changelog_entry_id`; published/scheduled index |
| `release_feedback` | Release ↔ shipped feedback link | primary key `(release_id, feedback_id)` |
| `activity_events` | Loop timeline | index `(workspace_id, created_at)` and subject |
| `email_deliveries` | Delivery log | unique provider message id where present |
| `email_suppressions` | Bounce/complaint/opt-out suppression | unique normalized email |
| `api_keys` | Hashed workspace keys | unique `key_hash` |
| `webhooks` | Workspace webhook endpoints | index `(workspace_id, active)` |
| `webhook_deliveries` | Delivery attempts and replay | index `(webhook_id, created_at)` |
| `jobs` | Durable queue | index `(status, run_at)` |

### Invariants

- `feedback_items.workspace_id` always equals the workspace of the linked post/release.
- `feedback_items.release_id` is the first release that shipped the item; `release_feedback` is the full many-to-many history.
- `votes_count` and `comments_count` are denormalized counters, reconciled from the child tables after each backfill batch.
- A deleted member leaves feedback and comments intact but anonymized: author FKs become `NULL`, `author_name` becomes `"Deleted member"`.
- Team users (`project_members`, `users`) are not workspace members unless they also joined a waitlist or member account.

---

## 3. Legacy inventory

| Legacy table | Rows become | Notes |
|---|---|---|
| `projects` | workspace | `projects.id` is `workspace_id` everywhere |
| `communities` | workspace site config | one per workspace; no new community object |
| `waitlists` | `waitlists` (unchanged) | still the waitlist table |
| `members` (`waitlist_subscribers`) | `workspace_members` + `waitlist_entries` | one member per email per workspace, one entry per waitlist row |
| `member_accounts` | linked `member_accounts` | add `workspace_member_id`; keep password and login state |
| `community_posts` | `feedback_items` | source `stream`, `legacy_post_id` |
| `community_post_likes` | `feedback_votes` | dedupe member/product-user overlap |
| `community_post_comments` | `feedback_comments` | preserve threading through an id map |
| `community_feedback_items` | merged into the source post's feedback item, or migrated as owner-authored items | no mirror rows remain |
| `community_roadmap_items` | `feedback_items` with `source = 'legacy_roadmap'` | status from stage; `complete` -> `shipped` |
| `community_changelog_entries` | `releases` | tag -> `tags: [tag]`; points preserved |
| `widget_submissions` | `feedback_items` with `source = 'widget'`, `visibility = 'internal'` | keep private until owner publishes |
| `community_group_members` | **not migrated to members in 2.0** | Groups are frozen; old tables stay read-only |
| `community_group_posts/comments/likes` | **not migrated** | Groups are frozen; preserve tables for rollback |
| `announcements` | **not migrated** | dead table, removed from the product |
| `broadcasts` | `broadcasts` (unchanged) | only the simple composer remains |
| `notifications` | unchanged in Phase 1 | new activity/notification rows are additive |

---

## 4. Normalization and dedup

### Email normalization

- `email = lower(trim(email))`.
- Empty or invalid emails are skipped and counted in the report.
- The original casing is not preserved. Display names, not addresses, are shown publicly.

### `workspace_members` merge rule

Group by `(workspace_id, normalized email)` across:

1. every `members` row joined through `waitlists.project_id`;
2. every `member_accounts` row joined through `communities.project_id`;
3. any future direct member source.

For each group:

| Field | Source precedence |
|---|---|
| `email` | normalized email |
| `name` | newest non-empty `member_accounts.name` -> newest confirmed waitlist name -> newest pending waitlist name -> `users.display_name` when a linked product user exists |
| `avatar_url` | newest non-empty `member_accounts.avatar_url` -> newest non-empty `members`/post avatar |
| `source` | `direct` when any linked account has `direct_member = true`, else `waitlist` |
| `first_seen_at` | earliest non-null timestamp across waitlist `created_at`, account `created_at` |
| `last_seen_at` | latest non-null of account `last_login_at`, `community_joined_at`, waitlist `confirmed_at`, account `updated_at` |
| `email_health` | the most recently checked non-`unknown` value from `members.email_health` |
| `metadata` | `{ legacyWaitlistEmails: [...], legacyMemberIds: [...], legacyAccountIds: [...] }` for traceability only |

Same email in two workspaces produces two independent members.

### `waitlist_entries` dedup

One row per `(waitlist_id, normalized email)`. If duplicate `members` rows exist for the same waitlist and email (mixed casing):

1. prefer a row with `confirmed_at` set;
2. then prefer the earliest `created_at`;
3. merge non-empty `fields` from the losers;
4. keep the winner's `referral_code`; record the discarded ids in the report.

`status` mapping:

| Legacy | New |
|---|---|
| `unsubscribed_at` not null | `unsubscribed` |
| `status = 'confirmed'` | `confirmed` |
| `status = 'unsubscribed'` | `unsubscribed` |
| anything else | `pending` |

`position`, `referral_code`, `referred_by`, `fields`, `source`, `confirm_token`, `confirm_token_expires_at`, `unsubscribe_token`, `confirmed_at`, `unsubscribed_at`, `ip_address` and `created_at` are copied unchanged.

### `member_accounts` link

- Link through the workspace's community: `member_accounts.community_id -> communities.project_id`.
- Match `lower(email)` to `workspace_members.email`.
- If no member exists (e.g. an account deleted after the member row), create one from the account with `source = 'direct'`.
- Enforce one linked account per `(workspace_id, workspace_member_id)`; if two account rows resolve to one member, keep the most recently active account and report the conflict.

### `feedback_items` merge rule

For every `community_posts` row:

- `workspace_id` = community's `project_id`.
- `author_member_id` = `workspace_member` resolved from `subscriberId`'s account email, or from `createdBy`'s user email when no member exists.
- `author_user_id` = `createdBy` when present.
- `author_name` = `authorName` snapshot.
- `anonymous` = `posts.anonymous`.
- `kind`:
  - `bug` when the tag contains `bug`;
  - `question` when the tag contains `question` or `help`;
  - `idea` for `feature`, `idea`, `request` or anything else.
- `status`:
  - `pending` / `in_review` -> `under_review`
  - `planned` -> `planned`
  - `in_progress` -> `in_progress`
  - `shipped` -> `shipped`
  - `closed` -> `closed`
- `visibility` = `public`, except scheduled posts (`scheduled_at > now()`) which stay `public` but keep `scheduled_at`.
- `topic_id` = topic resolved from the post tag.
- `votes_count` = live count of `community_post_likes` for the post.
- `comments_count` = live count of `community_post_comments`.
- `attachments` copied.
- `source = 'stream'`, `legacy_post_id` = post id.

For each `community_feedback_items` row:

- If `source_post_id` matches a migrated post, **do not create a second row**. Apply this overlay to the post's item:
  - `kind` from the mirror (the classifier may be more specific);
  - `status` from the mirror when it is further along: `pending < in_review < planned < in_progress < shipped`;
  - title/body only when the post's title/body are empty;
  - `legacy_feedback_item_id` is recorded in the report, not stored on the item (one legacy column per item already points at the post).
- If `source_post_id` is null, create an owner-authored item:
  - `author_member_id` and `author_user_id` null;
  - `author_name` from the mirror;
  - `source = 'owner'`, `visibility = 'internal'` (the mirror was owner-only, so nothing leaks to the public board), `legacy_feedback_item_id` = mirror id.

Counters are recomputed from `feedback_votes` and `feedback_comments` after both passes.

### Votes

For each `community_post_likes` row on a migrated post:

- Resolve `subscriber_id` -> `member_accounts.email` -> `workspace_member`.
- Resolve `user_id` -> `users.email` -> `workspace_member` when a member with that email exists.
- Insert `workspace_member_id` when resolved; otherwise keep `user_id`.
- Skip a post author's automatic self-upvote if it duplicates an existing vote.
- Unique partial indexes prevent duplicates.

### Comments

- Create one `feedback_comments` row per `community_post_comments` row.
- Maintain a map `legacy comment id -> new id`; resolve `parent_id` after all rows are inserted.
- Resolve author member/user with the same rules as posts.
- Preserve `author_name`, `author_avatar_url`, `anonymous`, `body`, `attachments`, `created_at`.

### Roadmap items

- One `feedback_items` row per `community_roadmap_items` row.
- `source = 'legacy_roadmap'`, `legacy_roadmap_item_id` = old id.
- `kind = 'idea'`, `visibility = 'public'`, `votes_count = 0`, `comments_count = 0`.
- `status`: `planned` -> `planned`, `in_progress` -> `in_progress`, `complete` -> `shipped`.
- `author_name` = workspace owner display name (or empty), `author_user_id` = workspace owner id.
- Topics created from `tag`.

### Releases

- One `releases` row per `community_changelog_entries` row.
- `workspace_id` = community's project id.
- `title`, `body`, `date`, `points`, `published`, `scheduled_at`,
  `published_at = scheduled_at or now()` when published.
- `tags = [tag]` when tag is non-empty.
- `legacy_changelog_entry_id` = old id.
- No automatic `release_feedback` rows exist after backfill.

### Widget submissions

- One `feedback_items` row per `widget_submissions` row.
- `workspace_id` = widget's project id.
- `kind`: `Bug` -> `bug`, `Feature` -> `idea`, `Improvement` -> `idea`, blank -> `idea`.
- `title` = first line of message (trimmed to 140), `body` = message.
- `status`: `new` -> `under_review`, `triaged` -> `under_review`.
- `visibility = 'internal'`.
- `source = 'widget'`, `legacy_widget_submission_id` = old id.

---

## 5. Backfill order and idempotency

Order matters for foreign keys:

1. `workspace_members`
2. `waitlist_entries`
3. `member_accounts.workspace_member_id`
4. `feedback_topics`
5. `feedback_items` from posts
6. merge `community_feedback_items`
7. `feedback_items` from owner-only mirror rows (no source post)
8. `feedback_votes`
9. `feedback_comments`
10. `releases`
11. `feedback_items` from roadmap items
12. `feedback_items` from widget submissions
13. reconcile counters
14. validate counts and report

Batching:

- 500 members, 500 posts, 1000 comments/votes per transaction.
- Every insert uses `ON CONFLICT` on the legacy id or natural key and updates the mutable fields.
- A `jobs` row or a local checkpoint file records the last processed id per table for resumability.
- The script is safe to run twice; the second run must report zero inserts and zero unexpected updates.

Validation report (no PII):

- workspaces scanned, members created/updated/skipped, duplicate emails merged;
- waitlist entries created, duplicates discarded;
- member accounts linked/unlinked;
- feedback items created from posts, merged with mirror, owner-only, roadmap, widget;
- votes and comments created/skipped;
- releases created;
- counter mismatches before/after reconciliation;
- orphaned rows (no workspace, no member, no post).

---

## 6. Dual-write points

Dual-write starts after the new tables exist and before any read switch. Each write is best-effort but logged: a failed mirror write must never fail the legacy write during Phase 1.

| Flow | Current location | New writes |
|---|---|---|
| Waitlist signup | `server/routes/waitlists.ts` public signup | upsert `workspace_members`, insert `waitlist_entries` |
| Confirm / OTP | `server/routes/waitlists.ts`, `server/lib/waitlist/*` | update entry status and `confirmed_at` |
| Unsubscribe | `server/routes/waitlists.ts` | update entry status and `unsubscribed_at` |
| Referral position | `server/routes/waitlists.ts` | update `position` |
| Member auth signup/login | `server/routes/member.ts`, `server/lib/member/*` | create/link member and account |
| Direct member creation | member auth page | upsert member with `source = 'direct'` |
| Stream post create/edit/delete | `server/routes/communities.ts` | upsert/soft-delete `feedback_items` |
| Post like/unlike | `server/routes/communities.ts` | insert/delete `feedback_votes`, update counter |
| Post comment/create/delete | `server/routes/communities.ts` | insert/delete `feedback_comments`, update counter |
| Owner feedback mirror | `server/routes/community-insights.ts` | stop writing after the read switch; until then write only the new feedback row |
| Roadmap create/update/delete | `server/routes/community-insights.ts` | upsert `feedback_items` with `source = 'legacy_roadmap'` |
| Changelog create/update/delete | `server/routes/community-insights.ts` | upsert `releases` |
| Widget submission | `server/routes/widgets.ts` | insert `feedback_items` with `source = 'widget'` |
| Email send | member/waitlist mail helpers | insert `email_deliveries` |
| Resend webhook | email webhook route | update delivery status, upsert suppression |
| Group invite | `server/routes/community-groups.ts` | **no dual write** (frozen) |

Dual-write is controlled by `V2_DUAL_WRITE` (server env) and is idempotent: retries use the same legacy ids.

---

## 7. Read switch and rollback

### Flags

- `V2_MEMBERS_READS` — member list and detail read `workspace_members`.
- `V2_FEEDBACK_READS` — public board, inbox, roadmap read `feedback_items`.
- `V2_RELEASES_READS` — changelog reads `releases`.
- Optional per-workspace allowlist `V2_WORKSPACE_ALLOWLIST` for a staged rollout.

### Sequence

1. Run the backfill in batches on a production snapshot and compare the report with the source counts.
2. Enable dual-write in production; monitor mirror-write failures.
3. Backfill production with dual-write on.
4. Switch internal workspaces to new reads.
5. Compare legacy and new payloads for a sample of workspaces (status, votes, comments, release dates).
6. Expand to 10%, then all workspaces.
7. Keep old tables read-only for 30 days.
8. Drop old tables only after the rollback window and a final validation.

### Rollback

- Flip the read flag back. No data is lost because dual-write is still on.
- If dual-write itself is faulty, disable it and treat the old tables as authoritative; then fix and re-run the idempotent backfill.
- Never drop or truncate an old table during the rollback window.

---

## 8. Retention and deletion

| Data | Rule |
|---|---|
| Deleted workspace | cascade all new tables through `workspace_id` |
| Deleted member | anonymize feedback/comments (`author_* = NULL`, name `"Deleted member"`), delete votes and waitlist entries, delete member account |
| Deleted product user | feedback/comments keep the snapshot name and set `author_user_id = NULL` |
| Email deliveries | keep 90 days, then purge; aggregate counts remain |
| Activity events | keep 365 days |
| Suppressions | keep until the provider clears the suppression or an admin removes it |
| Webhook deliveries | keep 30 days |
| Jobs | completed jobs kept 7 days; failed/dead kept 30 days |
| Migration report | keep 90 days, no PII |

Export and deletion requests must cover `workspace_members`, `waitlist_entries`, `member_accounts`, `feedback_votes`, `feedback_comments`, `email_deliveries`, `activity_events` and `notifications`.

---

## 9. Dry-run acceptance

- Disposable Postgres only (`V2_BACKFILL_DATABASE_URL` points at localhost or a scratch database).
- Legacy fixture created from the current schema and seeded with:
  - two workspaces;
  - one email on two waitlists and one direct account;
  - mixed-case duplicate emails;
  - posts with likes/comments, including anonymous and product-user authors;
  - mirror items with a further-along status and one owner-only item;
  - roadmap items, changelog entries, widget submissions.
- Expected: one member per `(workspace, email)`, every waitlist row linked, one feedback row per post/owner/roadmap/widget, comments preserve parents, releases preserve dates, counters match.
- Second run: zero new rows.
- Rollback: complete a dry run, restore the fixture snapshot, re-run; counts must match.

---

## 10. DDL appendix

This is the Phase 1 target. Phase 1 turns it into a numbered Drizzle migration; it is not applied to production from this document.

```sql
CREATE TABLE workspace_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email text NOT NULL,
  name text,
  avatar_url text,
  source text NOT NULL DEFAULT 'waitlist',
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  email_health text NOT NULL DEFAULT 'unknown',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX workspace_members_workspace_email_idx
  ON workspace_members (workspace_id, email) WHERE deleted_at IS NULL;
CREATE INDEX workspace_members_workspace_created_idx
  ON workspace_members (workspace_id, created_at DESC);

CREATE TABLE waitlist_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  waitlist_id uuid NOT NULL REFERENCES waitlists(id) ON DELETE CASCADE,
  workspace_member_id uuid NOT NULL REFERENCES workspace_members(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  position integer NOT NULL DEFAULT 0,
  referral_code text NOT NULL UNIQUE,
  referred_by text,
  source text,
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirm_token text,
  confirm_token_expires_at timestamptz,
  unsubscribe_token text NOT NULL,
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  ip_address text,
  legacy_member_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX waitlist_entries_waitlist_member_idx
  ON waitlist_entries (waitlist_id, workspace_member_id);
CREATE INDEX waitlist_entries_member_idx ON waitlist_entries (workspace_member_id);
CREATE INDEX waitlist_entries_waitlist_created_idx
  ON waitlist_entries (waitlist_id, created_at DESC);

ALTER TABLE member_accounts
  ADD COLUMN workspace_member_id uuid REFERENCES workspace_members(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX member_accounts_workspace_member_idx
  ON member_accounts (workspace_member_id) WHERE workspace_member_id IS NOT NULL;

CREATE TABLE feedback_topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  color text,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX feedback_topics_workspace_slug_idx
  ON feedback_topics (workspace_id, slug);

CREATE TABLE feedback_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_member_id uuid REFERENCES workspace_members(id) ON DELETE SET NULL,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  author_name text,
  anonymous boolean NOT NULL DEFAULT false,
  kind text NOT NULL DEFAULT 'idea',
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'under_review',
  visibility text NOT NULL DEFAULT 'public',
  topic_id uuid REFERENCES feedback_topics(id) ON DELETE SET NULL,
  votes_count integer NOT NULL DEFAULT 0,
  comments_count integer NOT NULL DEFAULT 0,
  release_id uuid,
  pinned boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz,
  hidden_at timestamptz,
  hidden_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  source text NOT NULL DEFAULT 'member',
  legacy_post_id uuid UNIQUE,
  legacy_feedback_item_id uuid UNIQUE,
  legacy_roadmap_item_id uuid UNIQUE,
  legacy_widget_submission_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_items_workspace_status_idx
  ON feedback_items (workspace_id, status, created_at DESC);
CREATE INDEX feedback_items_workspace_created_idx
  ON feedback_items (workspace_id, created_at DESC);
CREATE INDEX feedback_items_author_member_idx ON feedback_items (author_member_id);
CREATE INDEX feedback_items_author_user_idx ON feedback_items (author_user_id);

CREATE TABLE feedback_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feedback_id uuid NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE,
  workspace_member_id uuid REFERENCES workspace_members(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (workspace_member_id IS NOT NULL OR user_id IS NOT NULL)
);
CREATE UNIQUE INDEX feedback_votes_feedback_member_idx
  ON feedback_votes (feedback_id, workspace_member_id) WHERE workspace_member_id IS NOT NULL;
CREATE UNIQUE INDEX feedback_votes_feedback_user_idx
  ON feedback_votes (feedback_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE feedback_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feedback_id uuid NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES feedback_comments(id) ON DELETE CASCADE,
  workspace_member_id uuid REFERENCES workspace_members(id) ON DELETE SET NULL,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  author_avatar_url text,
  anonymous boolean NOT NULL DEFAULT false,
  body text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  hidden_at timestamptz,
  legacy_comment_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_comments_feedback_idx
  ON feedback_comments (feedback_id, created_at);
CREATE INDEX feedback_comments_parent_idx ON feedback_comments (parent_id);

CREATE TABLE releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  date text NOT NULL,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  points jsonb NOT NULL DEFAULT '[]'::jsonb,
  published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  scheduled_at timestamptz,
  legacy_changelog_entry_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX releases_workspace_date_idx ON releases (workspace_id, date DESC);
CREATE INDEX releases_workspace_published_idx
  ON releases (workspace_id, published, scheduled_at);

ALTER TABLE feedback_items
  ADD CONSTRAINT feedback_items_release_id_fk
  FOREIGN KEY (release_id) REFERENCES releases(id) ON DELETE SET NULL;

CREATE TABLE release_feedback (
  release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  feedback_id uuid NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (release_id, feedback_id)
);

CREATE TABLE activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id uuid REFERENCES workspace_members(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  type text NOT NULL,
  subject_type text,
  subject_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_events_workspace_created_idx
  ON activity_events (workspace_id, created_at DESC);
CREATE INDEX activity_events_subject_idx
  ON activity_events (subject_type, subject_id);

CREATE TABLE email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id uuid REFERENCES workspace_members(id) ON DELETE SET NULL,
  type text NOT NULL,
  provider text NOT NULL DEFAULT 'resend',
  provider_message_id text,
  status text NOT NULL DEFAULT 'queued',
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX email_deliveries_provider_message_idx
  ON email_deliveries (provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;
CREATE INDEX email_deliveries_workspace_created_idx
  ON email_deliveries (workspace_id, created_at DESC);
CREATE INDEX email_deliveries_member_idx ON email_deliveries (member_id);

CREATE TABLE email_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  reason text NOT NULL,
  source text,
  workspace_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  key_prefix text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_keys_workspace_idx ON api_keys (workspace_id);

CREATE TABLE webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhooks_workspace_active_idx ON webhooks (workspace_id, active);

CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id uuid NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  response_status integer,
  response_body text,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_deliveries_webhook_created_idx
  ON webhook_deliveries (webhook_id, created_at DESC);
CREATE INDEX webhook_deliveries_due_idx
  ON webhook_deliveries (status, next_attempt_at);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  run_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  locked_at timestamptz,
  locked_by text,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_due_idx ON jobs (status, run_at);
CREATE INDEX jobs_type_status_idx ON jobs (type, status);
```

---

## 11. Open questions for the Phase 0 review

1. **Group members:** confirm that frozen Groups are excluded from the member base. The current design does not migrate `community_group_members` into `workspace_members`.
2. **Product-user feedback:** user-authored stream posts keep `author_user_id` and only create a `workspace_member` if the same email exists in the member base. Confirm that team users should not appear in the public member list.
3. **Legacy roadmap duplicates:** roadmap items are migrated as their own feedback rows. Automatic duplicate merge is deferred; owners will see both until they merge manually.
4. **Vote identity:** a product user and a member may represent the same email. The backfill prefers the member vote and skips the duplicate.
5. **Email suppressions:** designed as global by normalized email, with `workspace_id` recorded as the origin. Confirm that a complaint in one workspace should suppress product email everywhere (recommended for deliverability).
