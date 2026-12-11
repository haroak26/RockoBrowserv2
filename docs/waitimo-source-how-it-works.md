# Waitimo Source — How It Works

> Companion to `docs/waitimo-source-plan.md`. This explains the mechanics in plain terms; the plan holds the schema, phases and quotas.
> **Status:** Proposal. Last revised 2026-11-12.
> **X decision:** scraper-first (Apify), behind a swappable adapter; official API v2 is the compliance-safe fallback and migration path.

---

## The problem with @-mention-only discovery

Searching `@productname` on X finds only people who deliberately tag you. That is a small slice of real feedback. Most of it is untagged: replies in your threads, posts naming the product without a handle, people comparing you to a competitor, or someone describing the exact problem you solve without naming you at all.

So Source is not a scraper with one search term. It is a **watchlist compiler plus a set of discovery lanes** that share one normalization and clustering pipeline.

---

## 1. Watchlist → queries

Each workspace stores a watchlist:

- product handles (`@waitimo`)
- domains (`waitimo.com`, `www.waitimo.com`)
- product names and misspellings (`"waitimo"`, `waitmo`, `wait imo`)
- feature phrases (`"waitlist referral"`, `"waitlist tool"`)
- competitor names (`userjot`, `launchlist`)
- exclusions (`-from:waitimo -filter:retweets`)
- language allowlist

Every term is compiled into a valid API query with a stable `query_id`, so the system can later report which terms actually produce approved feedback. Dead terms get pruned; high-yield terms get expanded with new misspellings and paraphrases.

---

## 2. Five discovery lanes

Each lane is an independent job. One lane hitting a rate limit or a tier downgrade does not stop the others.

| Lane | What it catches | How | Priority |
|---|---|---|---|
| **Mention** | `@handle`, domain links, quote tweets | actor run on handle/domain terms (API transport: filtered stream) | 1 |
| **Conversation** | untagged replies and quotes in threads you own | actor run on conversation ids, first 48h after posting | 2 |
| **Keyword** | people naming the product, domain or feature without tagging | actor run over compiled OR terms | 3 |
| **Competitor** | people complaining about or comparing rivals | actor run on competitor terms | 4 |
| **Author** | follow-up posts from people who already mentioned you | actor run with `fromUsers`, heavily capped | 5 |
| **Manual** | anything a human pastes in | none | always |

Each ingested item stores its lane and `query_id`. That is how tuning works later: approved-per-1,000-results, per lane and per term.

---

## 3. What happens to each hit

```text
fetch → normalize → dedupe → Stage 0 prefilter → classify (System 1) → embed → cluster → rewrite (System 2) → inbox candidate → human approve → feedback_item
```

1. **Normalize** into one `external_feedback_items` row: source, url, author, text, timestamp, lane, query.
2. **Dedupe by post identity** — the same tweet found by mention and keyword lanes is stored once.
3. **Stage 0 prefilter (no model)** — product-name/domain match, length, content hash, bot signatures. Target: discard 60–80% before any model call.
4. **System 1 classifier** — small, fast model returns strict JSON: is this feedback, what kind, product-relevant, with a confidence.
5. **Embed + cluster** — the raw item is embedded and compared with open candidates using pgvector. A near match attaches as an additional source; it does not create a new inbox row.
6. **System 2 rewrite** — runs only when a new cluster is created. Rewrites into a ≤90-char title and 1–2 sentence body, strips PII, never invents facts.
7. **Inbox candidate** — one row per issue, with every source link, author and confidence attached.
8. **Human approves** — creates a normal `feedback_items` row with provenance. Status, roadmap, changelog and notify work exactly as they already do.

The clustering step is what makes volume useful: 40 tweets about the same broken referral flow become **one candidate with `source_count=40`**, not 40 rows. Re-occurrence after shipping creates a fresh candidate linked to the old item — useful regression signal.

---

## 4. X: scraper-first, swappable transport

v1 runs an Apify actor. The official API v2 adapter sits behind the same interface as the fallback and migration path. No logged-in sessions.

**Scraper (default):** one actor run per lane with compiled search terms, conversation ids or `fromUsers`, capped by `maxItems`. Runs are batch, so "real-time" becomes "new since the last run" at each lane's interval. Cursor per lane: last seen tweet id or run timestamp.

**Official API v2 (fallback):** filtered stream for mentions, recent search with `since_id`/`next_token`, conversation expansion via `conversation_id:<id>`. Same fields, same lanes, same downstream pipeline — switching a workspace is a config change.

X results are the only metered resource (dataset items on the scraper, post reads on the API), so a **results budget allocator** spreads the monthly cap across lanes with daily limits and a reserve. When exhausted, ingestion pauses and Sources shows "results used / available". Degradation order when tight: author first, then competitor, then keyword breadth. No silent overage.

Cost behavior: unlike the official API's per-post price (the $5/1k assumption), scraper pricing is per 1,000 dataset items plus actor compute, so the same budget buys far more coverage. The bill still scales with query breadth, not polling frequency — `since_id`/run cursors make extra polls nearly free. Kill queries whose approved-per-1,000-results falls below threshold.

Scraper caveats: actors break when X changes, sessions can be throttled, and scraping may conflict with X's terms. Public data only, low volume, internal-only storage, per-source kill switch, and the official API as the durable path.

---

## 5. Worked example

Someone posts:

> "every waitlist tool I've tried is ugly. waitimo's referral links broke twice this week"

No `@mention`, no link.

1. Keyword lane query `"waitimo" -from:waitimo lang:en` returns it on the next poll.
2. Stored with `discovery_lane='keyword'`, `query_id='q-17'`.
3. Stage 0 passes (product name), System 1 classifies bug / product / 0.86.
4. Embedding near-matches the open candidate *"Referral links break after confirmation"* → attached as a second source.
5. The reviewer sees one inbox row: rewritten item, X chip, link, `2 sources`.
6. Approve → board item with provenance → status, roadmap, changelog, notify.

---

## 6. Measuring recall

You can never see what you never fetched, so recall is tracked through proxies:

- **Lane overlap** — how many mention items keyword lanes also caught. Low overlap means the watchlist is too narrow.
- **Thread capture** — share of replies in owned threads ingested within 48h.
- **Manual-add rate** — posts the owner pasted that Source missed. Each is a recall bug; mine its terms quarterly.
- **Yield per query** — approved candidates per 1,000 results per `query_id`.
- **Compression ratio** — external items per candidate; a falling ratio means clustering got too loose.
- **Coverage report** in Sources — "Watching 3 handles, 14 keywords, 5 competitors. Last 7 days: 412 results, 37 candidates, 12 approved, 4 manual adds."

This tuning loop, not the model, is what makes the system powerful: spend goes where approved feedback comes from.

---

## 7. What it cannot find

- Posts with zero product signal — no name, domain, competitor or feature phrase. No affordable system reads all of X; recall is bounded by the watchlist.
- Private accounts, DMs, login-only surfaces.
- Deleted posts after ingestion (honor deletions where the platform signals them).
- Platforms without an accessible API or permitted scraper.

The product states coverage honestly rather than implying omniscience.

---

## Where the rest lives

- Data model, adapters, pipeline detail, quotas, phases: `docs/waitimo-source-plan.md`.
- Reused infrastructure: `server/lib/jobs.ts`, `server/lib/community/ai.ts`, `server/lib/community/auto-feedback.ts`, `server/encryption.ts`.
- First slice: migration 0106 + Sources settings shell + HN adapter (plan §11, S0–S1).
