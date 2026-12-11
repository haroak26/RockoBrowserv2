# Rocko v7.5: the harness product

Status: rollback path (`ROCKO_PIPELINE=v7.5`). v8 is the default pipeline; see
`rocko-v8-how-it-works.md`. v6, v4 and v3 remain rollback paths.

v7.5 is a standalone pipeline. It imports no code from v1-v7. The writer never plans, never calls tools, never picks a format and never verifies itself. A `mistral-small-2603` (Mistral Small 4) writer produces the answer (`ROCKO_WRITER_MODEL`) through the EU regional endpoint, Liquid decision models plan and police every turn, and eight executable skills prepare the work, compress a brief, finalize the answer and run deterministic checks. Decisions stay on Liquid; only the writer runs on Mistral, and the writer falls back to Liquid's `lfm2.5-24b-a2b` when no Mistral key is configured.

## Loop

```
route guardrails
  → utility gate (deterministic noise check, then the d1 useful question riding the planner call)
  → attachments / vision
  → signals
  ├─ fast path: answer skill → writer → clean → stream
  └─ planner: 1 decision call (skill + shape + evidence + images + useful)
        → evidence prefetch (page reads and the hero-image decision run in parallel)
        → skill.prepare
        → brief compiler (≤250 tokens of skill instructions, plus a typo hint when the request contained misspellings)
        → writer (no tools, one call plus a bounded continuation)
        → skill.finalize
        → deterministic checks
        → one repair pass when checks fail and the workspace has material to write from
        → plan / verification / done events
```

A short, simple question skips the planner. The planner decision call answers five questions: skill, shape, evidence need, whether one good image of the subject would help, and whether the message is a useful request at all. Entity questions ("What is the Eiffel Tower?") always reach the planner, never the fast path. When the decision approves images, the answer runs on the `images` route for any skill, not just fact files, and the chosen hero image leads the final answer. When the decision model is down, entity subjects default to wanting images. A speculative web search starts during planning whenever the signals imply live evidence, and the evidence phase consumes its result instead of searching again.

Research and fact files use a second small decision call after evidence to produce 5-7 grounded points or 5-7 key facts. Unsupported points are dropped before they reach the writer. If a draft is cut off by the output limit, one continuation pass finishes it. When the deterministic checks fail, one repair pass rewrites the answer with the failing checks quoted back to the writer, and the repaired answer is only adopted when its own checks pass. Each writer pass is a numbered turn, and the final `done` event reports the real turn count instead of always reporting one.

## Reasoning containment

The writer never plans or verifies itself, and its analysis never reaches the user. Four layers enforce it:

1. a start gate holds the first sentence and suppresses meta commentary before anything streams;
2. a post-stream scrub strips meta sentences anywhere in the first 3,000 characters and drops a draft that was nothing but analysis instead of spending a rescue call;
3. a trailing scrub removes compliance notes ("This answer addresses the user's request") from the end;
4. a deterministic `no_reasoning` check fails the answer in diagnostics and drives the repair pass if anything survived.

Suppressed text is never shown twice: when a pass is rewritten after streaming started, the final answer replaces the streamed text in one `replace` event.

Image search uses the Parallel Images API (`/v1/images/search`). When the plan needs images, a d1.2 decision call chooses the best hero image from the ranked results, and images stay in the image evidence list instead of the citation source list. Fact files place the hero at the top of the dossier deterministically; every other skill prepends the chosen hero image to the finished answer, so a person, place or thing is shown before it is explained. Image attachments are read by `lfm3-vl-2b`, with `lfm3-omni-2b` as an automatic fallback, and when both fail the writer is told the image could not be read instead of being left to guess.

## Turns

A turn is one user message and one pipeline run. v7.5 writes once by default, then adds at most one bounded continuation and at most one repair pass:

- a continuation turn when the writer stops at the output limit;
- a repair turn when the deterministic checks fail.

The default path never exceeds three writer turns. Activities carry the real turn number and the final `done` event reports it. Conversation history is kept as whole user/assistant turns; the current user message is always included even when older turns exceed the character budget.

## Utility protocol

Not every message deserves a pipeline run. Two layers decide, and neither adds a round trip:

1. **Deterministic gate** (`utility-gate.ts`): pure noise ("asdf", "test", bare greetings), punctuation-only input and identity questions ("who are you?") are answered instantly with a canned reply. Zero model calls, zero search, zero latency.
2. **Decision gate**: the planner call carries a `useful` noul question. When the decision model rates a new-chat message below 0.55 (0.35 in an existing thread), the turn ends with the same instant reply instead of spending a writer call. The threshold is strict only for new chats, because short follow-ups in a thread are usually meaningful.

Both layers fail open: attachments always pass, a missing or failed decision never blocks, and the local gate only fires on exact noise. Real requests ("Hi! Can you help me plan a trip?") pass through untouched.

## Skills

| Skill | Shapes | Evidence | Writer produces |
| --- | --- | --- | --- |
| answer | direct, explain | none | prose |
| research | brief, fact-check | web | sourced brief |
| fact-file | snapshot, timeline, numbers, qa | web+images | identity + sections |
| compare | table, weighted | optional web | verdict + table |
| plan | steps, timeline | optional | steps or dated plan |
| write | email, message, document | optional | finished message |
| code | solution, debug, review | optional docs | code + note |
| transform | summarize, rewrite, extract | none | transformed text |

Only one skill is active. Domain knowledge from the old 61 skill list lives in per-skill playbooks that are loaded only when selected.

## Consistency hardening

The harness keeps output consistent and removes model habits deterministically:

- skill briefs never contain copyable scaffold phrases, so the writer cannot echo "lead answer" or "what to watch" back into the answer;
- echoed template labels (`Lead answer`, `Direct answer`, `What to watch`, `Points to cover`) are stripped in finalization, keeping the content and dropping the label;
- near-duplicate bullets are removed by token similarity: a bullet that repeats the lead paragraph (80% containment) or an earlier bullet in the same list (62% Jaccard overlap) is dropped, so summaries never restate themselves;
- the writer samples at temperature 0.4 (0.2 for code) for phrase-level consistency;
- the Mistral Small writer raises the floor: fewer spelling slips, thin drafts and reasoning leaks reach the repair layer, which remains a safety net, not a crutch.

## Response style

The default path aims for a clean chat answer rather than a report:

- lead with the answer, then two or three short paragraphs or a compact list;
- use bullets for parallel points and tables only for real comparisons with three or more items across two or more criteria;
- a table the writer produced mid-answer is kept exactly as it streamed; only a table that dominates the whole answer is converted to bullets, so streamed content never disappears at finalization;
- no H1 outside a document or fact file, and no horizontal rules or filler openers and closers;
- key-value tables are converted to bullets only when the table dominates the answer, because a table there usually reads worse;
- spelling, repeated words and known request typos are corrected in both the prompt and the finished answer, and when the request contained misspellings the writer prompt carries an explicit correction hint so the writer reads the intended terms;
- the client renders tables inside a rounded scroll container with a header row and zebra rows, and fenced code blocks get a language label and copy button.

## Writing block

Emails, messages and documents are delivered in an editable writing block instead of prose: a plain card with no header that the user can rewrite in place. Streaming updates stop overwriting the text the moment the user edits it, and a copy button sits in the corner. The writer is told to use clean bracketed placeholders such as `[Name]`, `[Location]` or `[Date]` when the request does not supply a specific name, place or date, instead of inventing one. These intent placeholders survive finalization and pass the placeholder check; junk placeholders (`[insert X]`, `[tbd]`, `{{...}}`) are still stripped.

## Structural finalization

The writer is not trusted with structure:

- fact-file: hero image, H1 name, identity line, 5-7 key facts, variant sections and `Last updated` are assembled deterministically;
- compare: verdict and table normalization;
- plan: numbering and dates;
- write: email subject line;
- code: fenced blocks;
- all skills: source stripping, placeholders, em dashes, duplicate paragraphs, citations and spelling fixes outside code and URLs;
- request typos are normalized before planning and writing, so the writer reads the intended term and does not echo the misspelling.

Checks are deterministic. The verification event exists for diagnostics and a quiet UI status, not a debug card. There is no semantic verifier in the default path. A failed check set triggers one bounded repair pass that quotes the failing checks back to the writer and adopts the rewrite only when the repaired answer passes; the repair is skipped when the workspace has no points, facts or evidence to write from, because a rewrite without material would only invite invention.

## Files

- `server/lib/rocko/v7_5/kernel.ts` — orchestration
- `server/lib/rocko/v7_5/utility-gate.ts` — two-layer prompt gate with instant canned replies
- `server/lib/rocko/v7_5/planner.ts` — 5-question planner and fast path
- `server/lib/rocko/v7_5/skills/` — executable skills and playbooks
- `server/lib/rocko/v7_5/evidence.ts` — web search, page reads and notes
- `server/lib/rocko/v7_5/image-decision.ts` — Parallel image search results ranked by a d1.2 decision call
- `server/lib/rocko/v7_5/signals.ts` + `options.ts` — query and comparison-option extraction
- `server/lib/rocko/v7_5/brief.ts` — compact writer prompt and whole-turn history
- `server/lib/rocko/v7_5/writer.ts` — streaming writer calls with turn numbers
- `server/lib/rocko/v7_5/finalize.ts` + `checks.ts` — deterministic output contract
- `server/lib/rocko/v7_5/model.ts` — writer provider and model selection
- `client/src/pages/chat/v75/` — dossier and message renderers
- `server/tests/rocko-v7-5.test.ts` — pipeline coverage

## Configuration

```bash
ROCKO_PIPELINE=v7.5
MISTRAL_API_KEY=
MISTRAL_BASE_URL=https://api.eu.mistral.ai
ROCKO_WRITER_MODEL=mistral-small-2603
ROCKO_PRICE_INPUT_PER_MTOK=0.165
ROCKO_PRICE_OUTPUT_PER_MTOK=0.66
ROCKO_VISION_MODEL=lfm3-vl-2b
ROCKO_VISION_MODEL_FALLBACK=lfm3-omni-2b
ROCKO_BRIEF_MODEL=lfm3-omni-2b
ROCKO_V75_ROUTE_TIMEOUT_MS=90000
ROCKO_V75_PLAN_TIMEOUT_MS=900
ROCKO_V75_BRIEF_TIMEOUT_MS=900
ROCKO_V75_IMAGE_DECISION_TIMEOUT_MS=1200
ROCKO_V75_SEARCH_WAIT_MS=2500
ROCKO_V75_SEARCH_TIMEOUT_MS=8000
ROCKO_V75_PAGE_FETCHES=2
ROCKO_V75_MAX_NOTES_CHARS=4000
ROCKO_V75_MAX_TOKENS=2048
ROCKO_V75_HISTORY_CHARS=8000
ROCKO_V75_REPAIR=1
```
