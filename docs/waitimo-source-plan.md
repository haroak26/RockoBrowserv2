# Waitimo Source — External Feedback Ingestion Plan

> **Status:** Proposal v2. Not started. Builds on the shipped 2.0 feedback loop; does not reopen any 2.0 locked decision.
> **Last revised:** 2026-11-12
> **Scope:** Discovering product feedback on X, Reddit, Hacker News and Slack, normalizing it into one place, filtering with a fast System 1 model, rewriting with a slower System 2 model, and landing it as reviewable feedback candidates inside Waitimo.
> **Rule:** Fetched content is untrusted input. Source connects to the existing Feedback Inbox as a candidate producer, never auto-publishes, and never republishes external content.
> **X decision:** scraper-first (Apify), behind a swappable adapter. Official X API v2 is the compliance-safe fallback and migration path. No logged-in session scraping.

---

## 1. Thesis

Waitimo already closes the loop for feedback posted *inside* the product. The gap is everything posted *outside* it: X replies, Reddit threads, Hacker News comments and Slack channels. That is where most early feedback actually lives, and it currently dies in tabs.

**Waitimo Source** is one pipeline:

```text
sources ──> normalize ──> dedupe/cluster ──> System 1 filter ──> System 2 rewrite ──> inbox candidates ──> human approves ──> feedback_items
```

The differentiator is not "another feedback inbox". It is that the owner reviews one queue of already-relevant, already-rewritten feedback, clustered by underlying issue, with every original link and author attached. Approving it closes the same loop 2.0 already ships: status, roadmap, changelog, notify.

"System 1 / System 2" is an architecture, not branding: a small, cheap, fast model decides *whether* an item is feedback and *which issue* it belongs to; a stronger model rewrites *what* it says. Both patterns already exist in `server/lib/community/ai.ts` and are proven by Arc Triage.

---

## 2. Where it sits in the product

- **Workspace settings → Sources.** New cardless section next to Access/Dev/Team. One row per connected source with status, last poll, results used, and disconnect.
- **Watchlist.** Per workspace: handles, domains, keywords, misspellings, competitor names, subreddits, Slack channels. Editable without a redeploy.
- **Feedback Inbox → "Sources" filter.** External candidates appear as a review queue alongside internal feedback. Approve, edit, merge, discard.
- **Public board is unchanged.** Approved items enter `feedback_items` with provenance columns; they render like any other item. Source URL and author are owner-visible only.
- **No new top-level nav.** Sources are plumbing, not a fourth product. This respects the 2.0 rule that the shell carries one feedback object.

---

## 3. What already exists (reuse, do not rebuild)

| Need | Existing piece | Location |
|---|---|---|
| Durable background work | `enqueueJob`, `registerJobHandler`, `FOR UPDATE SKIP LOCKED` worker | `server/lib/jobs.ts:22`, `:47`; started in `server/index.ts:21` |
| Model transport (Liquid AI) | `runModel` with timeouts, null-on-failure | `server/lib/community/ai.ts:31` |
| System 1 classifier | `classifyPostForFeedback` → JSON `{feedback, bug, feature_request}` | `server/lib/community/ai.ts:175` |
| System 2 writer | `writeFeedbackItems` → 1–2 items, "never invent facts" | `server/lib/community/ai.ts:229` |
| Deterministic fallback triage | `inferFeedbackKinds` tag/keyword rules, no model calls | `server/lib/community/auto-feedback.ts:110` |
| Per-day AI budget | `consumeBudget` + `community_ai_usage` | `server/lib/community/auto-feedback.ts:61`, `shared/schema.ts:1790` |
| Per-plan quotas | `PLAN_LIMITS.autoTriageRequests` (100/500/1500) | `shared/schema.ts:508` |
| Burst guard | 20 model calls/minute per community | `server/lib/community/auto-feedback.ts:33` |
| Secrets at rest | `server/encryption.ts` | `server/lib/mcp/keys.ts` pattern |
| Vector storage | pgvector extension + `vector(1536)` columns already in the DB | `migrations/0004_*.sql`, `0005_*.sql` |

New: source connections, discovery lanes, adapters, clustering, and the candidate review queue.

---

## 4. Data model

Migrations start at **0106** (latest is `0105_waitlist_join_order.sql`).

### `feedback_sources`

One row per connected source per workspace.

```text
id                uuid pk
project_id        uuid fk projects (cascade)
source            text  -- 'hn' | 'reddit' | 'x' | 'slack'
label             text  -- owner-facing name, e.g. "r/waitimo"
config            jsonb -- watchlist: handles, keywords, competitors, subreddits, channels
credentials       text  -- encrypted via server/encryption.ts (OAuth tokens, bot token)
cursor            jsonb -- per-lane since_id / last_ts / next_token
status            text  -- 'active' | 'paused' | 'error' | 'disconnected'
last_polled_at    timestamptz
last_error        text
created_by        uuid fk users
created_at, updated_at
```

Unique: `(project_id, source, label)`.

### `external_feedback_items`

Raw, normalized, deduped. Never rendered publicly.

```text
id                uuid pk
project_id        uuid fk projects (cascade)
source_id         uuid fk feedback_sources (cascade)
external_id       text  -- HN objectID, Reddit fullname, X id, Slack ts
url               text
author_handle     text
title             text
body              text
raw               jsonb -- trimmed payload; not the full API object
content_hash      text
discovery_lane    text  -- 'mention' | 'conversation' | 'keyword' | 'competitor' | 'author' | 'manual'
query_id          text  -- which compiled query/watchlist term found it
posted_at         timestamptz
fetched_at        timestamptz
state             text  -- 'new' | 'filtered_out' | 'needs_review' | 'candidate' | 'approved' | 'discarded'
classification    jsonb -- System 1 output + model + confidence
embedding         vector(768) -- of title+body, for clustering and paraphrase matching
```

Unique: `(source_id, external_id)`. Index `(project_id, state, fetched_at desc)`, ivfflat on `embedding`.

### `external_feedback_candidates`

One row per *issue*, not per post. This is what the reviewer sees.

```text
id                uuid pk
project_id        uuid fk projects (cascade)
kind              text  -- bug | feature_request | feedback
title             text  -- <= 90 chars
body              text  -- 1–2 sentences
model             text
source_count      integer -- how many external items collapsed into this issue
feedback_item_id  uuid fk feedback_items (null until approved)
review_state      text  -- 'pending' | 'approved' | 'edited' | 'merged' | 'discarded'
reviewed_by       uuid fk users (null)
created_at, reviewed_at
```

### `external_feedback_candidate_sources`

```text
candidate_id      uuid fk candidates (cascade)
external_item_id  uuid fk external_feedback_items (cascade)
primary key (candidate_id, external_item_id)
```

### Provenance on `feedback_items`

Add nullable columns to the existing table (`shared/schema.ts:1329`) instead of a join table:

```text
source         text   -- 'external' | null (native)
source_kind    text   -- 'hn' | 'reddit' | 'x' | 'slack' | null
source_url     text
source_author  text
```

This keeps the public board, roadmap, changelog and notify paths untouched.

---

## 5. Source adapters

Each adapter is one file under `server/lib/sources/` implementing a shared interface:

```ts
type SourceAdapter = {
  poll(source: FeedbackSource): Promise<NormalizedItem[]>;
  nextCursor(items: NormalizedItem[], previous: JobPayload): JobPayload;
  verify?(source: FeedbackSource): Promise<void>;
};
```

### 5.1 Hacker News (first)

- API: Algolia public search (`search_by_date`, `tags=comment|story`), no auth.
- Poll by workspace keywords: product name, domain, "Show HN" mentions.
- Cursor: highest `created_at_i`; dedupe on `objectID`.
- Zero cost and zero legal friction. This is the reference implementation.

### 5.2 Reddit

- OAuth2 installed-app flow; per-workspace connection stores the token set.
- Poll `/r/{subreddit}/new` and `/search?q=...&sort=new`; cursor on `created_utc`; dedupe on `name` (`t3_`/`t1_`).
- Respect the Reddit Data API terms: attribution, no bulk backfill beyond the recent window, honor rate headers and deletions.
- Allowlist of subreddits per source. Never crawl broadly.

### 5.3 Slack

- Workspace-admin install of the Slack app (OAuth v2). Scopes: `channels:history`, `groups:history` if private channels are enabled. No `chat:write` in v1.
- Push, not poll: Events API webhook at `POST /api/sources/slack/events` with signing-secret verification and `url_verification` challenge handling.
- Subscribe to `message.channels`; filter by the channel allowlist in `config`.
- Bot token encrypted at rest; disconnect deletes the token and queued items.

### 5.4 X — scraper-first, swappable transport

Two transports behind one adapter. `config.transport` selects `'scraper' | 'api'`; everything downstream (normalize, dedupe, cluster, rewrite) is unchanged.

**Scraper (default for v1):**

- Apify actor runs, started by `sources.fetch`. Inputs per lane: `searchTerms` (compiled watchlist queries), conversation ids / tweet URLs (conversation lane), `fromUsers` (author lane), `maxItems`, language.
- Async flow: start run → poll run state → read dataset items (`id, url, text, author, createdAt`). Cursor per lane: last seen tweet id or run timestamp.
- Batch, not real-time: the mention lane becomes "new posts since the last run" at its interval.
- Cost is per 1,000 dataset items plus actor compute — an order of magnitude below the official API's per-post reads. Same allocator, cheaper thresholds.
- Risks: actors break when X changes, sessions can be throttled, and scraping may conflict with X's terms. Mitigate: public data only, no login, low volume per query, internal-only storage, per-source kill switch, `status='error'` on repeated failed or empty runs.

**Official API v2 (fallback and migration path):**

- **Filtered stream** (`GET /2/tweets/search/stream` + `/stream/rules`) for real-time mentions.
- **Recent search** (`GET /2/tweets/search/recent`, 7-day lookback) with `since_id` / `next_token`.
- **Conversation expansion** via `conversation_id:<id>`.
- Fields: `id, text, author_id, created_at, conversation_id, public_metrics, lang`; `expansions=author_id,referenced_tweets.id`.
- Rate limits per 15-minute window with 429 backoff; monthly post-read caps by tier feed the same allocator with the higher $/post price.
- Switching a workspace is a config change, not a rewrite.

Compliance for both transports: store IDs and links, keep raw text internal and retention-limited, honor deletions where signaled, never redistribute content.

---

## 6. Discovery and recall: how it actually finds feedback

The naive version (search `@productname`, ingest 100 tweets) finds only deliberate mentions. Most feedback is untagged. Source therefore works like a **query engine over public conversations**, not a scraper.

### 6.1 Watchlist compiler

The workspace watchlist compiles into concrete, valid API queries:

| Input | Compiles to |
|---|---|
| Product handle | `@waitimo` |
| Domains | `waitimo.com`, `www.waitimo.com` |
| Product name + misspellings | `"waitimo" OR waitmo OR "wait imo"` |
| Feature phrases | `"waitlist referral" OR "waitlist tool"` |
| Competitors | `(userjot OR launchlist) (waitlist OR alternative OR switch)` |
| Exclusions | `-from:waitimo -filter:retweets` |
| Language | `lang:en` allowlist |

Every compiled query gets an id (`query_id`) so yield can be measured per term. The compiler validates syntax and keeps each OR-group under the API's query-length limits.

### 6.2 Discovery lanes

| Lane | Catches | X transport (scraper default) | Cost | Priority |
|---|---|---|---|---|
| **Mention** | `@handle`, domain links, quote tweets | actor run on handle/domain terms | low volume, batch | 1 |
| **Conversation** | untagged replies and quotes in threads you own | actor run with conversation ids | low | 2 |
| **Keyword** | people naming the product, domain or feature without tagging | actor run over compiled OR terms | main volume | 3 |
| **Competitor** | people complaining about or comparing rivals ("looking for a X alternative") | actor run on competitor terms | medium | 4 |
| **Author** | follow-up posts from people who previously mentioned you or a competitor | actor run with `fromUsers` | high, tightly capped | 5 |
| **Manual** | anything a human pastes in | none | zero | always |

Each ingested item records its lane and query. Lanes are independent jobs, so one failing lane (rate limit, tier downgrade) does not stop the others.

### 6.3 Results budget allocator

X results are the only metered resource: dataset items on the scraper transport, post reads on the API transport. The operator configures the monthly cap; the allocator spreads it per lane with daily caps and a reserve:

- Mention: one run per interval, bounded by new posts.
- Conversation: every owned thread, first 48 hours after posting.
- Keyword: the largest allocation, spent by query yield.
- Competitor: fixed daily cap, expand only if yield beats keyword.
- Author: last, capped hard; disabled first when budget is tight.

When the budget is exhausted, ingestion pauses until the next window and the Sources UI shows "results used / results available". No silent overage.

On the official-API transport, the mention lane uses the filtered stream and degrades to recent-search polling on `@handle`; the scraper transport runs the same lane on its interval. Same lane, same output, different latency.

### 6.4 Dedupe and clustering (the powerful part)

Three levels, applied in order:

1. **Post identity**: `(source_id, external_id)` unique. The same tweet found by mention and keyword lanes is stored once; the second lane only updates provenance.
2. **Near-duplicate content**: `content_hash` plus cosine similarity on `embedding` ≥ threshold (e.g. distance < 0.05) → same text, different post; keep one.
3. **Issue clustering**: cosine similarity of the raw item against open candidate embeddings (distance < 0.12, pgvector, per project). A match attaches the item to the existing candidate via `external_feedback_candidate_sources` and increments `source_count`; it does not create a new candidate.

Effect: 40 tweets about "referral links broke" become **one candidate with 40 sources**, not 40 inbox rows. This is what keeps the review queue usable and makes volume add signal instead of noise.

Clusters are per project and only match open candidates; approved or discarded candidates do not absorb future items. A later re-occurrence of an approved issue creates a new candidate linked to the old `feedback_item_id`, which is useful signal ("this shipped, but it regressed").

### 6.5 End-to-end example (untagged post)

1. Someone posts: *"every waitlist tool I've tried is ugly. waitimo's referral links broke twice this week"* — no @mention, no link.
2. Keyword lane query `"waitimo" -from:waitimo lang:en` returns it on the next poll; item stored with `discovery_lane='keyword'`, `query_id='q-17'`.
3. Dedupe: new `external_id`; embedding stored.
4. Stage 0 prefilter: product-name match → pass.
5. System 1: `feedback=true, kind=bug, relevance=product, confidence=0.86` → candidate path.
6. Clustering: embedding near-matches the open candidate *"Referral links break after confirmation"* → attached as a second source, `source_count=2`.
7. System 2 runs only because this is the cluster head (or when a new cluster is created): title ≤ 90 chars, two-sentence body, PII stripped.
8. The reviewer sees one inbox row: rewritten item, X chip, link, `2 sources`.
9. Approve → `feedback_items` row with provenance → status tabs, roadmap, changelog, notify work exactly as shipped.

### 6.6 Measuring recall and tuning

Recall can never be measured perfectly (you cannot see what you never fetched), but proxies are actionable:

- **Lane overlap**: percentage of mention items also caught by keyword lanes. Low overlap means keyword coverage is too narrow.
- **Thread capture**: percentage of replies in owned threads ingested within 48 hours.
- **Manual-add rate**: candidates pasted by the owner that Source missed. Each one is a recall bug; mine its terms quarterly.
- **Yield per query**: approved candidates per 1,000 results, per `query_id`. Prune dead terms, promote high-yield ones (including new misspellings and paraphrases suggested from approved items' n-grams).
- **Compression ratio**: external items per candidate. A dropping ratio means clustering thresholds are too loose.
- **Coverage report in Sources UI**: "Watching 3 handles, 14 keywords, 5 competitors, 2 subreddits. Last 7 days: 412 results, 37 candidates, 12 approved, 4 manual adds."

This tuning loop, not the model, is what makes the system "powerful": budget goes where approved feedback comes from.

### 6.7 What it cannot find

- Posts with zero product signal (no name, domain, competitor, or feature phrase). No affordable system reads all of X; recall is bounded by the watchlist.
- Private accounts, DMs, and login-only surfaces.
- Deleted posts after ingestion (honor deletions where the platform signals them).
- Content on platforms without a usable API.

The product must state coverage honestly rather than imply omniscience.

---

## 7. The model pipeline

### Stage 0 — cheap prefilter (no model)

Before any model call, drop items that cannot plausibly be feedback:

- product-name / domain / keyword match from the compiled watchlist,
- near-duplicate `content_hash` and repeated-author floods,
- minimum length, link-only posts, bot signatures.

Target: discard 60–80% of raw volume here. This is the main cost lever.

### Stage 1 — System 1 filter (fast, high recall)

Reuse the `classifyPostForFeedback` shape with a Source-specific prompt and strict JSON:

```json
{
  "is_feedback": true,
  "relevance": "product|competitor|off_topic|spam",
  "kind": "bug|feature_request|question|praise|other",
  "confidence": 0.0
}
```

Routing:

| Confidence | Relevance | Action |
|---|---|---|
| ≥ 0.8 | product | candidate path → clustering → rewrite |
| 0.5–0.8 | product | `needs_review` (raw preview, no rewrite) |
| < 0.5 | any | `filtered_out`, retained for tuning |
| any | competitor / off_topic / spam | `filtered_out` |

Budget: one unit per classified item, using the `community_ai_usage` pattern with a new `source_ai_usage` table (or a `kind` column on the existing one) and the same per-plan caps. Burst-limited per source. Model unavailability degrades to `needs_review`, never to a dropped item.

### Stage 2 — System 2 rewrite (strong model)

Runs only when clustering creates a new candidate, not for every post. Reuse `writeFeedbackItems` with a Source preamble:

- one or two items max, bug + feature split allowed (same rule as Arc Triage),
- title ≤ 90 chars, body 1–2 sentences,
- "never invent facts the post does not contain",
- suppress handles, emails and other PII in `title`/`body`; originals stay in `external_feedback_items`,
- every source link travels with the candidate so the reviewer can open the originals.

Store `model` on the candidate for tuning. Approve/edit/discard decisions tune lane weights and clustering thresholds; no fine-tuning in v1.

### Prompt-injection hardening (required)

Fetched posts are hostile input.

- Wrap fetched text in an explicit untrusted-content block and instruct the model to treat it as data only.
- Strip HTML/markdown control characters; cap length (title 200, body 4000) before sending.
- Validate every response against the JSON schema; discard anything off-shape. Never execute, link or render raw model output.
- The writer prompt never receives credentials or other tenants' data.

### Deterministic fallback

If no model transport is configured, Source still ingests. Items land as `needs_review` with `inferFeedbackKinds`-style keyword tags (`server/lib/community/auto-feedback.ts:110`). The pipeline is never blocked by AI availability, matching the Arc Triage contract.

### Embeddings

Add an `embedText` helper next to `runModel` using a hosted embedding model (768 dims) to match `vector(768)`. Embeddings are computed once per raw item after Stage 1, and once per candidate on creation. No other embedding spend.

---

## 8. Human-in-the-loop UX

**Sources settings (workspace):**

- Cardless rows: source, label, status tag, last poll, results used, item count, Disconnect.
- Add source: picker (HN / Reddit / Slack / X) → source-specific form → optional dry run showing 10 fetched items before saving.
- Watchlist editor: handles, domains, keywords, misspellings, competitors; shows per-term yield once data exists.
- Reddit and Slack show OAuth connect; X shows transport, results budget and plan requirement.

**Feedback Inbox → Sources queue:**

- Default filter: `needs_review` + `candidate`, newest first, with source chip, confidence and `source_count`.
- Row: rewritten title/body (or raw preview for needs_review), original author(s), links, Approve / Edit / Merge into existing / Discard.
- Bulk approve for high-confidence single-source candidates.
- Approve writes `feedback_items` with provenance; the public board shows it exactly like native feedback.
- Merge uses the deferred duplicate-merge path; v1 can mark the candidate `merged` and link it without a full merge UI.

**Per-source controls:** pause polling, delete source (purges credentials + raw items), retention setting for raw text (default 30 days after final review state).

---

## 9. Legal, privacy and data handling

| Source | Constraint |
|---|---|
| X | Scraper transport may conflict with X's Terms of Service; official API v2 is the compliance-safe path. Both transports: public data only, no logged-in sessions, IDs and links, internal-only raw text with retention limits, honor deletions where signaled, no redistribution. |
| Reddit | Data API terms: attribution, respect deletions and rate headers, no bulk backfill beyond the allowed window. |
| Hacker News | Algolia API is unofficial but tolerated; keep volume low, link to the item, no content mirroring. |
| Slack | Workspace-admin install and listed scopes. Content stays internal; deletion events purge. |

Global rules:

- Raw external text is internal-only. The public board shows the *rewritten* item, not the original.
- No public author display without owner opt-in; `source_author` is owner-visible.
- Disconnect = revoke token, delete credentials, purge queued raw items. Approved candidates keep their provenance link but not the raw body.
- Audit log entries for connect/disconnect/approve, consistent with existing `audit_logs`.
- Data processing disclosure in the privacy policy; Source off by default.

---

## 10. Quotas and packaging

Follow the Arc Triage model: charge for surface area, unlimited members, keep Free/Basic/Business.

| Plan | Sources | Classified items/day | X results/month |
|---|---|---|---|
| Free | HN only, 1 source | 100 | none |
| Basic | HN + Reddit + Slack | 500 | none |
| Business | All sources including X | 1,500 | capped by the operator's budget; shown in Sources |

- Enforced server-side with the same budget/usage pattern; over-cap items queue as `needs_review` rather than dropping.
- X results are additionally bounded by the allocator in §6.3; no overage. Scraper results are priced per 1,000 items, so the included cap can be set higher than on the official API; cost per approved candidate stays the tuning metric.
- No new tier. Do not add claims before the endpoints and caps exist (2.0 pricing-truth rule).
- Model cost is bounded by Stage 0 prefilter + the classifier; track cost per approved item as a guardrail.

---

## 11. Execution phases

| Phase | Focus | Exit criteria |
|---|---|---|
| **S0** | Schema + skeleton | Migration 0106; `feedback_sources`, `external_feedback_items`, `external_feedback_candidates`, `external_feedback_candidate_sources`; provenance columns on `feedback_items`; Sources settings shell |
| **S1** | HN end to end | Poll job runs on schedule, dedupes, lands raw items; dry-run UI shows fetched items; disconnect purges |
| **S2** | Pipeline + clustering | Stage 0 prefilter; System 1 routing; embeddings; pgvector clustering into candidates; System 2 rewrite; budget + burst + fallback |
| **S3** | Review UX | Approve/Edit/Discard/Merge; approval writes `feedback_items` with provenance; board renders them unchanged; lane/query instrumentation visible |
| **S4** | Reddit + Slack | OAuth installs, polling/events, allowlists, deletion handling |
| **S5** | X scraper + tuning | Apify transport, watchlist compiler, lanes (mention, conversation, keyword, competitor, author), results allocator, recall report; X behind Business; quotas enforced; audit logs; retention jobs; official API adapter specified as the migration path |

### Job topology

- `sources.poll` — recurring tick (existing worker loop) enqueues one `sources.fetch` per active lane due by its interval.
- `sources.fetch` — adapter call, normalize, dedupe, insert `external_feedback_items`, advance cursor.
- `sources.classify` — Stage 1 for one item; embeds and clusters; enqueues `sources.rewrite` when a cluster is created.
- `sources.rewrite` — Stage 2; writes candidate row.
- `sources.retention` — daily purge of expired raw items and stale cursors.
- All handlers registered via `registerJobHandler` (`server/lib/jobs.ts:22`); retries and dead-letter behavior come free.

Intervals: HN 10 min. Reddit 5 min per allowlisted subreddit batch. X scraper: mention 15–30 min, keyword 15–30 min, competitor 1–2 h, author daily, all bounded by budget; official-API transport runs the stream continuously and the same lane intervals on recent search. Slack push. Backoff on adapter errors with `status='error'` after repeated failures.

---

## 12. Metrics

**Pipeline**

- Items fetched/day by source and lane; Stage 0 discard rate.
- System 1 precision: approved ÷ (approved + discarded by reviewer).
- Yield per 1,000 results and per `query_id`; results consumed vs budget.
- Compression ratio: external items per candidate.
- Candidates per approved item; median ingest → candidate latency; cost per approved item.

**Recall proxies**

- Lane overlap (mention vs keyword); thread reply capture rate; manual-add rate.
- Watchlist suggestions accepted/rejected.

**Loop**

- Candidates approved within 7 days.
- Source items → feedback_items conversion.
- Approved items that reach a changelog entry (the 2.0 north star, now with external input).

**Guardrails**

- Adapter error rate and cursor staleness.
- Scraper run failure/empty-run rate; results budget exhaustion days per month.
- Items deleted by retention; disconnect purges completed.
- Model spend per workspace per day.

---

## 13. Risks and non-goals

### Risks

- **Scraper breakage or blocking** → swappable transport; the official API v2 adapter is the fallback and migration path; repeated empty/failed runs flip the source to `error` and alert.
- **ToS exposure from scraping** → public data only, no login, low volume, internal-only retention; legal review before GA and a per-source kill switch. Moving a workspace to the official API is a config change, not a rewrite.
- **Cost drift** → results-based budget; scraper items are cheaper than API reads but breadth still scales the bill; yield thresholds and the degradation order apply unchanged.
- **Prompt injection** → untrusted-content framing, schema validation, no raw model output rendering.
- **Noise floods** → Stage 0 prefilter, clustering, per-source rate caps, per-workspace burst limits.
- **Review fatigue** → issue clustering, confidence routing, bulk approve; queue capped by plan.
- **Scope creep into a social listening suite** → Source produces feedback candidates only; no sentiment dashboards, no reply automation.

### Non-goals for v1

- Logged-in session scraping, private surfaces, or redistributing scraped content.
- Auto-posting replies to X/Reddit/HN/Slack.
- Auto-publishing external items to the public board without review.
- Full-text mirroring or search across external platforms.
- Sentiment tracking, influencer scoring, competitor monitoring reports.
- Fine-tuning models per workspace.

---

## 14. Locked decisions

1. **One feedback object.** Source feeds `feedback_items` at approval; it never creates a second board or inbox.
2. **Human approves.** No external item reaches the public board without review in v1.
3. **System 1 filters, System 2 rewrites.** Same two-model split and transport as Arc Triage; no new AI vendor.
4. **Internal-only raw content.** Public surfaces show rewritten text; originals stay internal with links.
5. **X is scraper-first behind a swappable adapter.** Apify runs by default; official API v2 is the fallback and migration path. No logged-in session scraping.
6. **Lane-based discovery with a results budget.** No all-of-X crawling; recall is bounded and stated.
7. **Cluster before rewrite.** One candidate per issue, many external sources.
8. **HN first.** Ship the free, zero-friction source end to end before paid/oauth sources.
9. **Existing job queue.** No new worker infrastructure.
10. **No new plan tier.** Source quotas map to Free/Basic/Business like Arc Triage.
11. **Sources live in workspace settings, not the nav.** 2.0 shell stays as shipped.

---

## 15. Next step

1. Confirm the S0 schema, including clustering tables and `vector(768)`.
2. Land migration 0106 and the Sources settings shell with the watchlist editor.
3. Implement the HN adapter and `sources.fetch` behind a workspace flag.
4. Run the classifier over one week of HN items and record precision before building the review UI.
5. Benchmark Apify actor pricing, reliability and output shape; set scraper run limits and keep the official API adapter specified as the migration path.
