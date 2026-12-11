# Rocko v8.5: the tool-native conversation harness

Status: default pipeline (`ROCKO_PIPELINE=v8.5`). v8, v7.5, v6, v4 and v3
remain rollback paths.

v8.5 is a ground-up rebuild for Mistral Small 4 (`mistral-small-2603`, 119B
MoE, Apache 2.0) through the **EU regional endpoint**. The earlier harness
layers existed to compensate for a 1.7B writer: regex gates that contained
reasoning leaks, deterministic "cleanup" that rewrote em dashes and stripped
conversational openers, a separate 2B vision model that turned images into
notes, and a routing decision that answered for the writer. Mistral Small 4
makes all of that scaffolding unnecessary, so v8.5 deletes it:

- **The writer routes itself.** Mistral Small 4 has native function calling,
  so the writer decides when a turn needs live sources and calls
  `web_search` / `read_page` itself, inside hard budgets (two searches, three
  page reads, two tool rounds per turn). The d1.2-ultra decision call is
  demoted to a single usefulness question on ambiguous turns; obvious turns
  skip it entirely.
- **Images ride inline.** Mistral Small 4 is multimodal, so image attachments
  become `image_url` parts in the writer's own turn. No separate vision model,
  no lossy notes, one call. The Liquid fallback writer keeps the old
  `lfm3-vl-2b` notes pass.
- **Reasoning arrives in its own field.** The writer's thinking streams in a
  separate `reasoning` delta that v8.5 drops on the floor. No start gate, no
  post-stream scrubs, no meta-commentary regexes. Effort stays `none` for
  instant replies and switches to `high` only for high-stakes or long
  multi-part asks (`ROCKO_V8_5_REASONING_EFFORT`).
- **The output contract trusts the model.** Cleanup strips only true
  artifacts — `【…】` template brackets, `[n]†` citation artifacts, stray
  `<think>` tags, duplicated Sources sections, invisible characters — plus
  light, fence-aware spacing and list normalization. Em dashes, natural
  openers and closers, raw links and the model's own phrasing ship exactly as
  written. The prompt no longer bans anything stylistic and no longer asks
  for `[Name]`-style placeholders: missing details get a question or prose,
  never bracket tokens.

## Loop

```
guardrails
  → utility gate (deterministic noise check, then one d1 `useful` question on ambiguous turns)
  → signals (conversation-aware)
  → speculative web search starts when the thread clearly implies live evidence
  → writer turn: Mistral Small 4 (EU), streaming, whole conversation
      ├─ images inline as content parts
      ├─ tools: web_search (ranked sources → numbered notes) + read_page
      ├─ tool rounds: ≤2, each search/page inside its own deadline
      └─ reasoning in its own field → dropped, never gated
  → one bounded continuation when the output limit cuts the reply
  → output safety → artifact-only cleanup → citation checks → verification → done
```

## Turns

A turn is one user message and one writer thread. The model may spend its
first round on tool calls and its second on the answer; the final round
always writes the reply, with tools removed if the budget is spent. Short
follow-ups that need no live evidence keep the smaller output budget. The
`done` event reports the real writer-call count.

## Skills

Skills are the tools plus one-line style guidance in the system prompt.
There are no rigid shapes, word budgets or repair passes: the writer cites
search results as `[1]`, `[2]` against the numbered notes, and the client
renders the source strip from the `search_results` events, so a Sources
section the writer adds is stripped as an artifact.

## Fallbacks

- No `MISTRAL_API_KEY` → the Liquid `lfm2.5-24b-a2b` writer runs with a
  deterministic evidence pass (one search, page reads, numbered notes in the
  system prompt) and the old vision-notes path for images.
- The provider rejects tools → the request retries without them (provider
  layer), and the turn degrades to the direct route.
- The d1 usefulness call misses its `900ms` deadline → the turn proceeds.
- The speculative search produces nothing → the tool runs its own live
  search inside the search timeout.

## Files

- `server/lib/rocko/v8_5/kernel.ts` — turn orchestration and the bounded tool loop
- `server/lib/rocko/v8_5/model.ts` — Mistral Small 4 writer, tool-call aggregation, reasoning-effort passthrough
- `server/lib/rocko/v8_5/prompt.ts` — natural voice, tool guide, whole-turn history
- `server/lib/rocko/v8_5/tools.ts` — web_search / read_page, source registry, budgets
- `server/lib/rocko/v8_5/vision.ts` — inline image parts + the Liquid fallback notes pass
- `server/lib/rocko/v8_5/text.ts` — artifact-only output contract
- `server/lib/rocko/v8_5/gate.ts` — deterministic gate + the one-question d1 usefulness call
- `server/lib/rocko/v8_5/signals.ts` — conversation-aware signals and queries
- `server/lib/rocko/v8_5/guardrail.ts` + `safety.ts` — guardrails and output safety
- `server/lib/rocko/v8_5/utility.ts` — titles, routines and chat-config check
- `server/tests/rocko-v8-5.test.ts` — pipeline coverage

## Configuration

```bash
ROCKO_PIPELINE=v8.5
MISTRAL_API_KEY=
MISTRAL_BASE_URL=https://api.eu.mistral.ai
ROCKO_WRITER_MODEL=mistral-small-2603
ROCKO_PRICE_INPUT_PER_MTOK=0.165
ROCKO_PRICE_OUTPUT_PER_MTOK=0.66
ROCKO_V8_5_ROUTE_TIMEOUT_MS=90000
ROCKO_V8_5_PLAN_TIMEOUT_MS=900
ROCKO_V8_5_SEARCH_WAIT_MS=3000
ROCKO_V8_5_SEARCH_TIMEOUT_MS=8000
ROCKO_V8_5_PAGE_FETCHES=2
ROCKO_V8_5_PAGE_FETCH_WAIT_MS=1500
ROCKO_V8_5_MAX_NOTES_CHARS=4000
ROCKO_V8_5_MAX_TOKENS=2048
ROCKO_V8_5_FOLLOW_UP_MAX_TOKENS=700
ROCKO_V8_5_HISTORY_CHARS=12000
ROCKO_V8_5_MAX_TOOL_ROUNDS=2
ROCKO_V8_5_REASONING_EFFORT=auto
```

The price defaults include the 1.1x regional upcharge Mistral bills on the
EU endpoint. `MISTRAL_BASE_URL=https://api.mistral.ai` switches back to the
global endpoint (standard pricing). Evals:
`npx tsx scripts/eval-rocko.ts --pipeline=v8.5`.
