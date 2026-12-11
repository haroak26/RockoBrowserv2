# Infrastructure 2.0: boards, waitlists and members

Status: plan for review  
Builds on: `docs/boards-design.md`  
Scope: app data model, access model, member-facing surfaces, owner settings and migration

## 1. The problem

The product now has three overlapping ways to describe the same people and spaces:

- **Waitlists** keep subscribers in `members` (the legacy table name), while 2.0
  also writes `workspace_members` and `member_accounts`.
- **Boards** are the new primitive, but the owner editor still exposes many
  board-specific settings, so every new board feels like another product to set
  up.
- **Community** still exists as the legacy public feed and config, even though
  boards and threads are the new model.
- A person can be a waitlist subscriber, a member account, a workspace member
  and a board member with four different statuses and no single place to answer
  “what am I waiting for?”.

The result is a complex mental model for owners and an opaque experience for
members. The goal is not to remove capability. The goal is one person, one
membership and one obvious next action, while keeping boards flexible.

## 2. Target model

Five nouns, one identity:

| Noun | Definition | Owns |
| --- | --- | --- |
| **Workspace** | The product and its brand. | Members, billing, boards, waitlists, releases, domain. |
| **Member** | One person in the workspace, keyed by lower-cased email. | Applications, board memberships, email preferences, notifications. |
| **Waitlist** | An acquisition channel. | Signup form, referrals, confirmation, source attribution. |
| **Board** | A public or private space. | Visibility, posting policy, stacks, threads, membership policy. |
| **Thread** | A post, request, bug or discussion. | Status, stack, votes, comments, followers. |

Supporting objects:

- **Board membership** joins a member to a board with a role and status.
- **Application / access request** is the member-facing request for a board or
  for workspace updates when no board is available yet.
- **Stack** is a category inside a board.
- **Update** is an owner-authored announcement delivered to members even when
  no board is public yet.

The rule stays the same as `boards-design.md`:

> The workspace owns the people. A board decides who can read it and post in it.
> A stack filters the threads inside it.

## 3. One member identity

### 3.1 Rename waitlist subscribers to members

“Waitlist subscriber” is an acquisition status, not a person type. Every
user-facing and infrastructure name becomes **member**.

| Today | Tomorrow |
| --- | --- |
| `members` table (waitlist subscribers) | `members` = workspace person |
| `waitlist_subscribers` concept in API/UI | `waitlist_members` join rows |
| `workspace_members` | canonical member record (absorbed) |
| `member_accounts` | credentials for a member |
| `subscribers` in analytics | `members` |
| subscriber count | member count |
| waitlist subscriber list | workspace member list filtered by waitlist |

Database plan:

1. Create `members` as the canonical workspace person with
   `workspace_id`, lower-cased `email`, name, avatar, source and timestamps.
2. Rename the legacy waitlist table to `waitlist_members` and point it at
   `members` plus the waitlist. It keeps position, referral code, confirmation
   and signup fields.
3. Move `workspace_members` rows into `members`, then replace foreign keys.
4. Keep `member_accounts.member_id` as the credential reference.
5. Leave compatibility views (`waitlist_subscribers`, `subscribers`) during the
   rollout so old routes keep reading until the API switch.

No table or route is removed until every read path has moved.

### 3.2 One status per relationship

Do not overload one status column for four meanings. Keep them separate:

- **Member lifecycle:** `invited`, `pending`, `active`, `unsubscribed`, `blocked`
  for the workspace.
- **Waitlist entry:** `pending`, `confirmed`, `unsubscribed` for one campaign.
- **Board membership:** `invited`, `requested`, `active`, `left`, `removed`,
  `declined`, `blocked` for one board.
- **Application:** `draft`, `submitted`, `under_review`, `approved`, `declined`,
  `waitlisted`, `closed` for one access request.

The member-facing tracker derives one headline from these rows, so a person
never has to understand the table split.

## 4. Applications and the member home

### 4.1 Why an application is a first-class object

A member can arrive before any board exists, or before the board they want is
published, or while a private board is reviewing them. Today that state is
scattered across waitlist status, community status and board membership.

Introduce `board_applications` (or `member_applications` if it targets the
workspace without a board):

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `workspace_id` | required |
| `member_id` | required |
| `board_id` | nullable; null means “workspace updates / no board yet” |
| `source` | `waitlist`, `board`, `invite`, `link`, `import` |
| `status` | `submitted`, `under_review`, `approved`, `declined`, `waitlisted`, `closed` |
| `message` | optional member note |
| `decision_note` | optional owner note |
| `decided_by`, `decided_at` | audit |
| `created_at`, `updated_at` | |

Unique active application per `(member_id, board_id)`; a declined request can be
reopened with a new row so history stays intact.

### 4.2 Member home

Every workspace gets one member-facing page: **`/m`** (custom domains:
`/member`).

It answers four questions in order:

1. **Where am I?** Application status, waitlist position, board access.
2. **What can I open?** Boards available to this member, public or private.
3. **What changed?** Owner updates, release notes, thread replies.
4. **What do I do next?** Verify email, complete an application, accept an
   invite or open a board.

Blocks:

- **Application tracker:** one card per pending request, with status, timeline,
  owner note and a withdraw action.
- **Your boards:** accessible boards with role and unread activity.
- **Updates from the team:** owner-authored updates, delivered whether or not a
  board is connected.
- **Profile and email preferences:** workspace-level, not per board.

If a waitlist has no board connected, its confirmation still creates the
member, starts an application to the workspace update feed and lands on `/m`.
The owner sees that application alongside board applications.

### 4.3 Approval flow

| Situation | Member sees | Owner action |
| --- | --- | --- |
| Public board, open join | Board immediately | None |
| Public board, request to post | Board read-only; application submitted | Approve or decline |
| Private board, invite | Invite card; board stays 404 until accepted | Invite, resend, revoke |
| Private board, request link | Application form; board stays 404 | Approve or decline |
| Board not published | “Board is not open yet” + owner updates | Publish the board |
| No board connected to waitlist | Tracker + owner updates | Post an update or connect a board |

Approval creates or updates one `board_members` row transactionally, then emits
an access event. Revoking access is immediate on the next board read.

## 5. Board settings without per-board sprawl

The data model is per board, but the owner experience should not be five copies
of the same settings page.

### 5.1 Workspace defaults

Add a small `workspace_board_defaults` concept, stored on the workspace:

- default visibility
- default posting policy
- default join policy
- default stack template
- default notification settings

New boards inherit these. The board editor shows “Using workspace default” with
a single override control. Owners only see complexity when they opt into it.

### 5.2 One settings surface

Board settings become one page with five stable sections:

1. **General:** name, description, icon, colour.
2. **Access:** public/private, posting, joining, members, invites, applications.
3. **Stacks:** one list, reorder and archive, no nested settings.
4. **Threads:** moderation, pinned threads, defaults.
5. **Publish:** draft/active/quiet/archived, link, preview.

The full-page editor already has this rhythm: Preview, Stacks, Connect and
Publish. Keep the same headers, cardless rows and save bar on every surface.
“Advanced” settings collapse behind a disclosure rather than becoming a second
page.

### 5.3 Templates and bulk actions

- Board templates: Feedback, Beta, Blank. Each seeds stacks and a welcome
  thread.
- Workspace defaults can be applied to existing boards in one action.
- Bulk actions across boards: archive, change visibility, invite a waitlist.
- Before creating board #3, show current board counts and ask “could this be a
  stack?”

This keeps boards powerful while removing the repeated setup tax.

## 6. API and services

### 6.1 Consolidate the owner API

```
GET    /api/boards
POST   /api/boards
GET    /api/boards/:id
PATCH  /api/boards/:id
POST   /api/boards/:id/publish
GET    /api/boards/:id/stacks
POST   /api/boards/:id/stacks
PATCH  /api/boards/:id/stacks/:stackId
DELETE /api/boards/:id/stacks/:stackId
GET    /api/boards/:id/members
PUT    /api/boards/:id/members
GET    /api/boards/:id/applications
POST   /api/boards/:id/applications/:applicationId/approve
POST   /api/boards/:id/applications/:applicationId/decline
GET    /api/members
GET    /api/members/:id
GET    /api/applications
POST   /api/applications
GET    /api/updates
POST   /api/updates
```

### 6.2 One resolver and one access helper

Every board read and child read goes through:

```
resolveWorkspace(viewer) -> board -> membership -> canRead
```

- Public, private, draft and archived rules live in one module.
- Threads, comments, votes, followers, search, sitemap, email previews and
  counters call the same helper.
- Private boards return 404 outside the board member set.
- Internal threads stay team-only inside public boards.

### 6.3 Join-rule evaluation as an event

Member creation, waitlist confirmation, invite acceptance and application
approval all call one idempotent `evaluateJoinRules(memberId, reason)` service.
It inserts board memberships in a single transaction and never re-adds a
terminal row.

## 7. Reliability and performance

1. **One identity write path.** All member creation goes through
   `upsertMember`; waitlists, boards, invites and imports are callers.
2. **Transactional outbox for email and notifications.** Access grants and
   releases write an outbox row in the same transaction; a worker delivers and
   retries. No fire-and-forget promises on the request path.
3. **Denormalised counters.** `threads_count`, `members_count`, `last_activity_at`
   on boards; `votes_count`, `comments_count` on threads. Recompute jobs repair
   drift.
4. **Indexes first.** `(board_id, status, created_at)`,
   `(board_id, stack_id, created_at)`, `(member_id, status)`,
   `(workspace_id, email)`, partial indexes for public/active boards.
5. **Keyset pagination.** Threads, members and applications use cursor pages;
   no offset scans.
6. **Cache only public reads.** One short TTL for anonymous public board
   payloads, invalidated by board/thread mutations. Private reads are never
   shared.
7. **Idempotent writes.** Publish, approve, join and invite accept idempotency
   keys or unique constraints so double clicks cannot duplicate access.
8. **Health checks.** Board activation, first reply, quiet boards and failed
   deliveries are first-class jobs, not ad-hoc queries.

Target budgets:

- Public board payload: one board lookup + one thread page + one count query
  per cold request (under 6 queries).
- Member home: one member lookup + one application list + one board list.
- Access check: one indexed membership lookup; cached per request only.

## 8. Migration plan

### Phase 0 — schema and backfill (in this branch)

- `boards`, `board_stacks`, `board_members`, `board_join_rules`.
- `feedback_items.board_id` and `stack_id`.
- Main board per community, stacks from topics/tags, approved members,
  join rules, thread backfill.
- Owner boards API and UI, public board read page.
- Compatibility: legacy community and feedback routes still work.

### Phase 1 — member identity

- Backfill `members` from `workspace_members`, `member_accounts` and waitlist
  subscriber rows by lower-cased email.
- Dual-write member creation.
- Rename UI copy: subscriber → member everywhere.
- Keep compatibility views for old queries.

### Phase 2 — applications and member home

- Add applications table and API.
- Replace waitlist-only confirmation state with member + application state.
- Ship `/m` tracker, updates and board list.
- Owner application inbox with approve/decline.

### Phase 3 — board settings simplification

- Workspace board defaults.
- One board settings page, templates, bulk actions.
- Remove duplicated old community/groups editor routes behind redirects.

### Phase 4 — switch reads and remove aliases

- Public boards under `/b/:slug`; `/c/:slug` 301s to the Main board.
- `/feedback` resolves the Main board.
- Remove legacy community and group code paths.
- Keep legacy URLs redirecting for at least one release.

### Backfill mapping

| Legacy | Canonical |
| --- | --- |
| `communities` | `boards` (Main) |
| `community_groups` | private boards |
| `members.community_status` | member + board membership + application |
| `feedback_topics` | `board_stacks` (Main) |
| `feedback_items.topic_id` | `feedback_items.stack_id` |
| `community_posts` | threads on Main |
| waitlist subscriber | member + waitlist entry |
| group invite | board invite membership |
| board settings | workspace defaults + board overrides |

## 9. UX principles

- **One next action per screen.** The member home and the board editor always
  end in one clear primary button.
- **Quiet defaults.** A board is useful immediately; settings are optional.
- **Shared language.** Member, board, stack, thread. “Subscriber”, “post”,
  “topic” and “group” disappear from user-facing copy.
- **Full pages for real work.** Stacks, Connect and Publish use the same
  full-page cardless surface. Side panels stay for lightweight previews.
- **No empty public boards.** The publish gate and seeded welcome thread remain.
- **Private means invisible.** Private boards return 404 and never appear in
  directories, search, sitemap or email previews.

## 10. Success measures

- Percentage of workspaces with 2+ active boards.
- First thread within 7 days of activation.
- First non-owner reply within 48 hours.
- Application decision time (median).
- Member home visits before first board visit.
- Percentage of members with access to 2+ boards.
- Support requests about setup and “where is my access?”.
- Public board cache hit rate and p95 response time.
- No increase in private-content exposure incidents.

## 11. Deliberate non-goals

- Nested boards or inherited permissions.
- Per-board billing or per-board custom domains.
- Chat or direct messages.
- Cross-workspace identity in v1.
- A second notification preference centre per board.
