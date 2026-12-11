# Boards: product and data design

Status: draft for review (review pass 2)  
Replaces: Community, community groups, the group stream and the single feedback board  
Keeps: one workspace, one member base, one feedback loop

## TL;DR

A workspace can have **many boards**. A board is a public or private space with its own members, posts and filters. **Stacks** are the filters inside a board. They are not access groups.

The whole model is four nouns:

| Noun | What it is | What it is not |
| --- | --- | --- |
| **Workspace** | The product and its brand. Owns the member base, billing, waitlists and releases. | A board |
| **Board** | A named space such as Main, Private Beta or Mobile Bugs. Has visibility, members and posting rules. | A separate community or a group |
| **Stack** | A filter and category inside a board, such as Bugs, Ideas or Build notes. | A permission boundary or a nested board |
| **Thread** | One post, request, bug or discussion with votes, comments and status. | A chat message |

One person is one **member** per workspace. That member can belong to many boards. Team users always have access to every board.

Boards are flat and have a lifecycle. **Main** is the default board, not a parent. An empty public board is never published: a board must have an audience source and seeded content before it goes live.

## The one-sentence model

> The workspace owns the people. A board decides who can read it and post in it. A stack filters the threads inside it.

## Board hierarchy

Boards are **flat**. Main is the default board, not a parent. The workspace board index is the navigation layer:

- **My boards:** every board the member can access, public or private.
- **Discover:** active public boards in the workspace directory.
- **Invites:** pending private board invitations.

That gives the "main board and sub-board" feel without creating permission inheritance. If a proposed sub-board is only a category, it is a **stack**. If it has a different audience, it is a **board**.

Do not nest boards. Nested permissions create ambiguous cases (can a private parent have a public child?), duplicate access checks, complicate URLs and SEO, and recreate the community/group split this design removes. If navigation grouping is needed later, add workspace-level **board sections** that group boards for display only, with no access inheritance. That is a later addition, not v1.

## Why this replaces Community and Groups

Today the same idea exists in two places:

- **Community:** chapters and branding, with a feed and a feedback board.
- **Groups:** private cohorts with their own stream.

That forces owners to choose between a space for everyone and a space for a cohort, and it duplicates members, URLs, emails and moderation. Boards collapse both into one primitive:

- A **public board** is the new community feed and public feedback surface.
- A **private board** is the new group: a beta cohort, design partners or an internal roadmap.
- A workspace can have several of each, without creating another community or another login.

The rule is simple: **if two people need a different audience, that is a board. If the same audience needs a different category, that is a stack.**

## Visibility and access

Boards have two visibility values.

| Visibility | Who can read | Who can join | Public directory | Search engines |
| --- | --- | --- | --- | --- |
| **Public** | Anyone with the link | Anyone can join, or request to post | Listed when active | Indexed when active |
| **Private** | Board members and team only | Invited, or request via a shared link | Never listed | Never indexed |

Private boards return **404**, not 403, to signed-out visitors and non-members. Their existence should not leak. A team member or moderator can share a request link that opens a minimal request page; the board itself still returns 404 until the request is approved. Private boards are never shown as locked tiles or directory entries.

If request-only boards need to be discoverable later, add a third `unlisted` visibility (link-only, not indexed) instead of exposing private boards. That is an open decision, not v1.

| Visibility | Join policy | Listed | Indexed | Meaning |
| --- | --- | --- | --- | --- |
| **Public** | `open` | Yes | Yes | Anyone can join to post. |
| **Public** | `request` | Yes | Yes | Anyone can read; joining needs approval. |
| **Private** | `request` | No | No | Link-only request page; board stays hidden. |
| **Private** | `invite` | No | No | Invite only. |

`public + invite` and `private + open` are invalid combinations. If an unlisted board with open joining is needed, that is the future `unlisted` visibility.

### Posting

Each board has one posting policy:

| Policy | Who can create threads, comment and vote |
| --- | --- |
| **Team** | Workspace team only. Members can read and follow. Useful for announcements. |
| **Members** | Active board members and the workspace team. |

There is no guest posting in v1. Posting always requires a workspace member identity, which is created through email verification, waitlist confirmation or an invite. This keeps the member base clean and avoids a second moderation system.

### Roles

Two role systems stay separate on purpose.

**Workspace team roles** are unchanged: owner, admin, editor, viewer.

**Board roles** only describe a member inside a board:

| Board role | Can read | Post, comment, vote | Approve requests | Invite existing members | Moderate |
| --- | --- | --- | --- | --- | --- |
| **Member** | Yes | Yes | No | No | No |
| **Moderator** | Yes | Yes | Yes | Yes | Yes |

Only the workspace team can change board settings, visibility, stacks and external invites. Moderators keep the room clean; they do not own the board.

The workspace team does not need `board_members` rows. Team access is derived from the workspace role, so adding a teammate never requires touching every board.

## Board lifecycle and health

Boards are cheap to create and easy to abandon. The product should prevent empty public boards rather than punish owners later.

### Creation gate

A board can be saved as a draft at any time. It can be **published** only when:

1. It has an audience source: an `all_members` rule, a waitlist rule, or at least a small set of accepted or invited members.
2. It has at least one stack. Public boards also need at least one seeded thread.
3. A moderator is assigned for non-default boards.

Main is created with the workspace and satisfies these automatically through `all_members`. Private boards with invited members and a purpose are valid even before their first thread; empty **public** boards are not.

### Seed content

Templates should seed a welcome thread and two or three prompts, not just stacks. A board with perfect stacks and zero threads is still empty. The first thread should explain what belongs here and who it is for.

### Lifecycle

| State | Meaning | Discovery |
| --- | --- | --- |
| **Draft** | Being set up; not published. | Team only |
| **Active** | Published and has content. | Listed if public |
| **Quiet** | No new threads for about 30 days. | Delisted from directory; links still work |
| **Archived** | Retired by the team. | Read-only or 301 to Main |

Quiet boards are not deleted. Owners see a nudge and can seed a thread, invite members, merge into another board or archive. Archiving is always reversible until the old URLs are redirected.

### Consolidation and sprawl

- Add a **merge board** action: move threads to another board, preserve authors and votes, and 301 the old URL.
- Before creating board #3 or later, ask whether the new space is a stack and show the current board's thread and member counts.
- Unlimited boards on Business is a sprawl risk. Board limits should count **active** boards, with archived boards excluded, and the creation gate applies on every plan.
- Success is not "more boards". It is boards with members, threads and replies.

### Health metrics

- Board activation: first thread within 7 days.
- First non-owner reply within 48 hours.
- At least 5 active members.
- Percentage of public boards with zero threads at 14 days.
- Merge and archive rate.
- Directory click-through rate.

## Data model

```
projects (workspace)
  └── boards
        ├── board_stacks
        ├── board_members ── workspace_members
        ├── board_join_rules
        └── threads
              ├── thread_votes
              ├── thread_comments
              └── thread_followers

workspace_members
  └── member_accounts (one login per workspace member)

projects
  └── releases ── release_threads ── threads
```

### boards

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | workspace; cascade delete |
| `name`, `slug` | slug unique per workspace, not globally |
| `description` | short board purpose |
| `icon`, `color` | presentation only |
| `visibility` | `public` or `private` |
| `posting` | `team` or `members` |
| `join_policy` | `open`, `request` or `invite`; constrained by visibility |
| `status` | `draft`, `active`, `quiet` or `archived`; only active public boards are listed |
| `is_default` | one per workspace; receives legacy `/feedback` traffic |
| `last_activity_at` | denormalised for health and directory ordering |
| `features` | optional list preserved from groups for beta boards |
| `created_by`, timestamps | |

The default **Main** board is created with the workspace and cannot be deleted while it is the only board. It can be archived after another board exists. Other boards start as `draft` and pass the creation gate before they become `active`.

### board_members

| Column | Notes |
| --- | --- |
| `board_id`, `workspace_member_id` | unique pair |
| `role` | `member` or `moderator` |
| `status` | `invited`, `requested`, `active`, `left`, `removed`, `declined` or `blocked` |
| `source` | `waitlist`, `invite`, `request`, `link`, `import`, `api` |
| `invite_token`, `invite_expires_at` | single-use invite; cleared on accept |
| `requested_at`, `decided_by`, `decided_at` | request audit |
| `invited_by`, `joined_at`, `removed_at` | audit |

Blocking is board-scoped. A workspace-wide ban remains a separate workspace concern.

`left`, `removed`, `declined` and `blocked` are terminal for join rules. An `all_members` rule must never silently re-add someone the board removed.

### board_stacks

| Column | Notes |
| --- | --- |
| `board_id`, `name`, `slug` | unique per board |
| `color`, `description`, `position` | |
| `is_default` | fallback stack; cannot be archived while threads use it |
| `archived_at` | archive, never hard-delete |

The pair `(board_id, id)` is the target of the thread stack foreign key, so a thread cannot reference a stack from another board.

Stacks are board-scoped versions of today's feedback topics. Every thread has exactly **one** stack. Status is independent of stack:

- **Stack** answers "what is this about?"
- **Status** answers "where is it in the work?"

That keeps the model honest and prevents stacks from becoming a second permission system.

### threads

This is today's `feedback_items` with `board_id` added and `topic_id` renamed to `stack_id`. The product name is **thread**; the table can keep its current name during migration.

| Column | Notes |
| --- | --- |
| `board_id` | required; the access boundary |
| `stack_id` | required; must belong to the same board via composite FK `(board_id, stack_id)` |
| `author_member_id`, `author_user_id` | one is set, or both null for anonymised/deleted authors |
| `author_name`, `author_avatar_url` | snapshot for deleted and anonymous authors |
| `kind` | `discussion`, `idea`, `bug`, `question` |
| `title`, `body`, `attachments` | |
| `status` | `open`, `under_review`, `planned`, `in_progress`, `shipped`, `closed` |
| `visibility` | `public` or `internal`; internal notes are team-only inside any board |
| `pinned`, `hidden_at` | moderation |
| `votes_count`, `comments_count` | denormalised counters |
| `source` | member, owner, widget, api, migration |
| `scheduled_at`, timestamps | |

Existing votes, comments, followers and activity events keep their shape and point at threads. Access is checked against the thread's board before any child row is read. Internal threads and comments also require team access through `canReadThread`; board access alone is not enough.

### Member identity

The member model becomes workspace-scoped, not community-scoped.

| Today | Tomorrow |
| --- | --- |
| `member_accounts.community_id` | `member_accounts.workspace_member_id` |
| One account per community | One account per workspace member |
| Community membership is a column on `members` | Board membership is a row in `board_members` |
| Groups gate private streams | Board visibility gates private content |

`workspace_members` remains the canonical person: one row per lower-cased email per workspace. `member_accounts` remains the credential record. Board membership is the join between a person and a board.

`member_accounts` already carries `workspace_member_id` in the current schema; make that the tenant key and deprecate `community_id`. Do not add a second `workspace_id`, because it is derivable through the member. `communities` is already unique per project, so the migration is smaller than the table suggests.

This is the most important change in the design: **login is workspace-level, access is board-level.** A member signs in once and sees every board they belong to, plus every public board.

Access is still checked on every request. A valid workspace session never implies board access: every board read and every child read resolves the board and calls the access helper. Removing a member from a board does not invalidate their workspace login, but the next board read fails immediately.

Cross-workspace identity is a real limitation at Stripe/Mintlify scale. Keep it as a v1 non-goal, but decide later whether an account layer above the workspace is needed.

### Join rules

`board_join_rules` makes automatic access explicit and auditable:

| Column | Notes |
| --- | --- |
| `board_id` | |
| `source` | `all_members` or `waitlist` |
| `waitlist_id` | set when source is `waitlist` |
| `created_by`, timestamps | |

Add a unique constraint on `(board_id, source, waitlist_id)` with `nulls not distinct` so a rule cannot be duplicated.

Examples:

- Main board: `all_members`. Every confirmed workspace member joins automatically.
- Private Beta board: `waitlist = private-beta`. Only confirmed members of that waitlist are added.
- Design Partners board: no rule. Members are invited manually.

Rules are evaluated when a member is created or a waitlist entry is confirmed. The operation is idempotent: it inserts a membership only if one does not exist. Rules skip any membership in `left`, `removed`, `declined` or `blocked`, so a removal is not undone by the next evaluation.

## Access flows

### 1. Waitlist signup to board member

1. Person confirms a waitlist entry.
2. Workspace member is created or matched by email.
3. The member account is created if this is their first surface.
4. Join rules run. Main board and any matching beta board memberships are created with `source = waitlist`.
5. The member lands on the workspace board page, signed in, with the correct boards visible.

### 2. Public board visitor

1. Visitor opens `<workspace>.waitimo.site/b/main`.
2. They can read the board and its public threads.
3. To post, they join: email, verification, name.
4. They become a workspace member and an active member of that board.
5. If the board is `posting = team` or `join_policy = request`, they can read and follow; posting waits for approval.

### 3. Private board invite

1. Team invites an email from board settings.
2. A pending `board_members` row with an invite token, expiry and inviter is created.
3. The invite email links to board sign-in or sign-up.
4. On accept, the member account is created or matched, the row becomes `active`, and the board opens.
5. Expired invites can be resent. Accepted invites are single-use and the token is cleared.

### 4. Request to join

1. A workspace member opens a private board through a shared request link.
2. If `join_policy = request`, they request access. The board itself still returns 404 until approval.
3. Moderators see the request in board settings and approve or decline.
4. Approval creates an active membership. Declining keeps the request visible for audit.

### 5. Visibility changes

Changing a board from public to private is a security action:

- Non-member sessions lose access immediately.
- Public search results and the board directory entry disappear.
- Existing invitations remain valid.
- Existing members remain members.
- The confirmation dialog states how many people will lose access.

Changing an **active** private board to public publishes the board and its public threads to the directory and search engines. Draft and quiet boards do not become discoverable until they are active. Internal threads stay internal.

## Stacks in practice

Stacks are deliberately boring:

- A board starts from a template:
  - **Feedback:** General, Ideas, Bugs.
  - **Beta:** Build notes, Beta bugs, Feedback.
  - **Blank:** General.
- Owners can add, rename, recolor, reorder and archive stacks.
- A thread picks one stack when it is created and can be moved later.
- The board filter bar shows **All stacks** plus each stack with a count.
- Status filters remain orthogonal: `All stacks · Planned · Newest`.
- Roadmap and changelog are workspace-level views. They can be filtered by board; they do not get their own copies per board.
- Maximum stacks: 4 on Free, 8 on Basic, 16 on Business. This is enough to filter without turning a board into a taxonomy project.

Stacks never gate access. A private board keeps all its stacks private. A public board keeps all its stacks public. If someone needs a different audience, they need a board, not a stack. If a proposed sub-board is only a category, make it a stack.

## UX surfaces

### Workspace app

- The Live navigation item **Community** becomes **Boards**.
- Boards open to a board index with **My boards**, **Discover** (active public boards) and **Invites**, plus a create button.
- The create flow asks for a template, an audience source and seed content. A board stays a draft until it passes the creation gate.
- A board page is the familiar feed silhouette:
  - Header: icon, name, description, visibility badge, member count, Join or Manage.
  - Filter row: stacks, status, sort, search.
  - Composer: new thread with a stack selector.
  - Thread rows: author, stack, status, votes, comments, last activity.
- Board settings are a tab, not a new product: General, Stacks, Members, Invites, Moderation, Health, Danger.
- Board health shows activation, quiet status, zero-thread warnings and merge or archive actions.
- Team dashboards aggregate across boards. Board analytics are a filter on the existing member and feedback analytics.
- Collect mode keeps waitlists and boards side by side. Boards are not gated by the old launch stage; visibility is the publish control.

```
┌ Main ───────────────────────────── Public · 1,248 members · Manage ┐
│ All stacks   Bugs   Ideas   Build notes            Top ▾  New thread  │
├────────────────────────────────────────────────────────────────────────┤
│ ▲ 42   Maya R. · Bugs · Planned                                        │
│        Invite link opens the homepage on iOS                           │
│        #12 · 7 comments · updated 2h ago                               │
├────────────────────────────────────────────────────────────────────────┤
│ ▲ 19   Priya S. · Ideas · Under review                                 │
│        Pin a starter thread for new members                            │
│        #18 · 3 comments · updated yesterday                            │
└────────────────────────────────────────────────────────────────────────┘
```

### Public site

- `<workspace>.waitimo.site/boards` lists active public boards. Draft and quiet boards are omitted.
- Each public board lives at `/b/<board-slug>`.
- Legacy `/c/<community-slug>` redirects to the default board's `/b/...` with a 301.
- `/feedback` redirects to the default board.
- Custom domains stay workspace-level and serve every public board under the same host. There is no per-board domain.
- Private boards are omitted from the directory, sitemap and search, and return 404 to outsiders.

### Email and notifications

- Board invite, request approved, request declined.
- Thread reply, status change, release shipped, new follower.
- Optional board weekly digest, off by default.
- Existing member email preferences remain workspace-level; board membership does not create a second preference centre.

## Product direction: what powerful means

Power comes from one primitive exposed everywhere, not from more surface area. Five pillars:

- **Access:** email-domain auto-join, SSO/SAML, SCIM, custom roles and an audit log.
- **Workflow:** saved views, duplicate merge, assignment and SLAs, a moderation queue and board templates.
- **Platform:** a public API, webhooks (`thread.created`, `status_changed`, `member.joined`), a widget, import/export, OpenAPI and idempotency keys.
- **Public experience:** fast pages, search, SEO, themes, custom domains and embeds.
- **Intelligence:** board health, Arc Triage, digests and engagement analytics.

Roadmap:

1. **v1:** core boards, stacks, threads, visibility, join rules, roles, directory and migration.
2. **v1.1:** workflow tools, API and webhooks, health analytics, templates and merge.
3. **v2:** navigation-only board sections, enterprise access, automation rules and integrations.

The differentiator is the closed loop: **feedback → roadmap → changelog → notification**. Borrow Mintlify's polish and Stripe's API-first consistency, not their information architecture.

Do not add chat, direct messages, nested permissions or per-board billing. Those stay deliberate non-goals.

## Plans and limits

Unlimited members stay true on every plan. Boards replace groups, so the paid surface area moves to boards and private access.

| | Free | Basic | Business |
| --- | --- | --- | --- |
| Boards | 1 | 3 | Unlimited |
| Private boards | 0 | 3 | Unlimited |
| Stacks per board | 4 | 8 | 16 |
| Members | Unlimited | Unlimited | Unlimited |
| Board moderators | — | Yes | Yes |
| Attachments | — | Yes | Yes |
| Board analytics and CSV | — | Yes | Yes |
| Custom domain | — | — | Yes, workspace-level |
| Arc Triage | 100/day | 500/day | 1,500/day |

Board limits count **active** boards; archived boards do not count. The creation gate and health prompts apply on every plan, including Business unlimited. The existing limits table keeps `groups` as a deprecated alias until the migration is complete.

## Migration

| Today | Tomorrow |
| --- | --- |
| `communities` | `boards`, one **Main** board per workspace |
| `community_groups` | private boards |
| `community_group_members` | `board_members` with mapped status |
| `community_group_posts` | threads on the group's board in a **General** stack, kind `discussion` |
| `community_posts` | threads on Main with the old tag mapped to a stack |
| `community_post_likes` | thread votes |
| `community_post_comments` | thread comments, parents preserved |
| `feedback_items` | threads on Main with `topic_id` mapped to `stack_id` |
| `feedback_comments`, `feedback_votes`, `feedback_followers` | unchanged; they now inherit board access from the thread |
| `members.community_status*` | backfilled into `board_members`, then deprecated |
| `feedback_topics` | board-scoped stacks, split by board when needed |
| `waitlists.community_id` | a `waitlist` join rule on Main and any converted group board |
| `member_accounts.community_id` | `workspace_member_id`; one login per workspace member |
| duplicate member accounts in one workspace | merged by lower-cased email before the unique key moves |
| community and group state | board `status` and membership terminal states |
| `/c/:slug` | 301 to the default board `/b/:slug` |
| group invites | private board memberships with invite token, expiry and status |
| group posts without a title | thread title from the first sentence, or "Update" |

Migration order:

1. Add the access helpers and permission-matrix tests before any read path changes.
2. Add `boards`, `board_stacks`, `board_members`, `board_join_rules` and `threads.board_id`.
3. Dual-write new community and group activity into boards while the old UI still reads the old tables.
4. Backfill Main boards, stacks, memberships, threads, board status and `last_activity_at`. Reconcile counts.
5. Merge duplicate member accounts and switch the login key to `workspace_member_id`. Keep existing sessions valid.
6. Switch reads to boards behind a workspace flag.
7. Redirect old URLs and freeze the old editor.
8. Remove community/group routes and tables in a later release.

Every step must be reversible until step 8. The default board keeps a stable legacy mapping so shared links never break during the rollout. Validate that no private board name, thread, counter or email preview leaks before switching reads.

## Access check

One helper owns the rule so no route can drift:

```ts
canReadBoard(viewer, board):
  if viewer.isTeam: true
  if board.status == "draft": false
  if board.visibility == "public": true
  return boardMembership(viewer, board)?.status == "active"

canReadThread(viewer, thread):
  if !canReadBoard(viewer, thread.board): false
  if thread.visibility == "internal": return viewer.isTeam
  return true

canParticipate(viewer, board):
  if viewer.isTeam: true
  if board.status == "archived": false
  if board.posting == "team": false
  return boardMembership(viewer, board)?.status == "active"

canModerate(viewer, board):
  if viewer.isTeam: true
  return boardMembership(viewer, board)?.role == "moderator"
    && boardMembership(viewer, board)?.status == "active"
```

Every thread, comment, vote and follower read resolves the thread's board first and calls `canReadBoard`, then `canReadThread`. Hiding a board hides all of its children without touching each child table. Internal threads and comments are team-only even inside a public board. Counters, search, sitemap and email previews use the same helpers.

The permission matrix is tested before reads switch: private 404s, internal threads inside public boards, child rows, denormalised counters, search, sitemap and email previews.

## Invariants

These are enforced in the database and in one server access helper:

1. Every thread belongs to a board and a stack, and the stack belongs to the same board through a composite FK.
2. A board slug is unique per workspace.
3. A workspace member is unique by lower-cased email.
4. Team access is derived, never duplicated per board.
5. Private board content never appears in public queries, search, sitemap or email previews.
6. Removing a member from a board never deletes their workspace identity or their activity.
7. Archiving a stack moves its threads to the default stack or blocks until they are moved.
8. Every board read and write checks `workspace access → board visibility → board membership` in that order.
9. Internal threads and comments are team-only, even inside a public board.
10. Join rules never re-add a membership in `left`, `removed`, `declined` or `blocked`.
11. Only `active` public boards appear in the directory, sitemap or search.
12. An empty public board cannot be published.

## Rollout and success

Ship in four phases:

1. **Schema and migration** — no visible change.
2. **Private beta boards** for a small set of workspaces. Measure whether owners create more than one board and whether members join more than one.
3. **Public boards and directory** with redirects from communities.
4. **Groups migration** and community retirement.

Success metrics:

- Percentage of workspaces with 2+ active boards.
- Board activation: first thread within 7 days.
- First non-owner reply within 48 hours.
- At least 5 active members per active board.
- Percentage of public boards with zero threads at 14 days.
- Merge and archive rate for quiet boards.
- Directory click-through rate.
- Member access to 2+ boards.
- Median time from member confirmation to first board visit.
- Reduction in support requests about groups and community setup.
- No increase in private-content exposure incidents.

## Deliberate non-goals

To keep the product calm:

- No nested permissions. Boards are flat; optional navigation-only sections are a later addition.
- No per-stack permissions or private stacks.
- No direct messages or chat.
- No per-board billing or per-board custom domains.
- No cross-workspace member identity in v1.
- No forum categories beyond boards and stacks.
- No private board teasers in the public directory.

## Open decisions

1. Should a public board be able to accept posts without joining, using verified guest email? Recommendation: no for v1.
2. Should moderators be able to invite external emails, or only team? Recommendation: team only; moderators invite existing workspace members.
3. Should board member lists be visible to all board members or only moderators? Recommendation: visible to members, counts only to public visitors.
4. Can a private board become the workspace's default board? Recommendation: no; the default board must be public and stable for legacy URLs.
5. Should request-only boards be discoverable by workspace members? Recommendation: not in v1; add an `unlisted` visibility later if demand is real.
6. Should Business have unlimited boards or unlimited active boards? Recommendation: unlimited total, but the creation gate and health prompts apply; revisit after measuring sprawl.
7. Is cross-workspace identity needed? Recommendation: non-goal for v1; design an account layer above the workspace later if it becomes a real customer requirement.

The design is intentionally small: one workspace, many boards, one stack per thread, one member identity per workspace. Everything else is a setting on top of those four nouns.
