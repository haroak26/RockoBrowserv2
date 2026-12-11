# Rocko v8: the conversation harness

Status: rollback path (`ROCKO_PIPELINE=v8`). v8.5 is the default pipeline;
see `rocko-v8-5-how-it-works.md`. v7.5, v6, v4 and v3 remain rollback paths.

v8 is a ground-up rebuild of the chat harness. It drops the per-message skill
machinery of v1-v7.5 and treats the thread the way a chat product does: one
conversation, one writer, turns that carry. A `mistral-small-2603` (Mistral
Small 4) writer produces every reply through the **EU regional endpoint**
(`https://api.eu.mistral.ai`) when a Mistral key is configured, Liquid
`d1.2-ultra` makes at most one routing decision per turn, and everything else
is deterministic. Without a Mistral key the writer falls back to Liquid's
`lfm2.5-24b-a2b`.

## Why v8

v7.5 treated every message as a fresh task: a planner picked one of eight
skills, a shape, an evidence plan and a hero-image policy per message, so
follow-ups ("what about Paris?") were re-planned from scratch and the
conversation felt like forty one-shot queries instead of one thread. v8 fixes
the turn model itself:

- **Whole turns travel with the thread.** The writer receives whole
  user/assistant turns, newest first under a character budget, and the
  current message always arrives intact. The system prompt instructs the
  writer to resolve pronouns and shorthand against earlier turns, answer the
  follow-up the user actually means, never re-explain covered ground and
  never reintroduce itself mid-thread.
- **Routing is conversation-aware.** Short follow-ups inherit their subject
  from the last user message before signals run, so "what about the EU one?"
  routes like the turn it continues. The decision call sees the recent
  conversation and judges route and usefulness in context.
- **One decision per turn, not five.** A single d1.2-ultra call answers two
  questions: does this turn need live sources, and is the message worth a
  writer call. Obvious turns skip it entirely.
- **Reply length matches the ask.** A short follow-up on the direct route
  gets a smaller output budget instead of a full report's worth of tokens.

## Loop

```
guardrails
  → utility gate (deterministic noise check, then the d1 `useful` question riding the routing call)
  → vision (image attachments read in parallel with routing)
  → signals (conversation-aware)
  ├─ deterministic web: explicit URL or live-evidence wording → search, no model routing call
  ├─ deterministic direct: short simple ask → writer, no model routing call
  └─ one d1.2-ultra call: route (direct | web) + useful
        → speculative web search runs during the decision when signals imply live evidence
        → evidence (web route only): search + ranked sources + page reads + numbered notes
        → writer: Mistral Small 4 (EU), streaming, whole conversation, no tools
        → one bounded continuation when the output limit cuts the reply
        → deterministic cleanup
        → checks → verification event → done
```

## Turns

A turn is one user message and one pipeline run. The writer is called once;
at most one bounded continuation pass finishes a reply that stopped at the
output limit, and the final `done` event reports the real turn count.
There is no repair pass, no second decision after evidence, and no
per-message re-planning: the thread is the plan.

## Utility protocol

Two layers, neither adding a round trip:

1. **Deterministic gate** (`gate.ts`): pure noise ("asdf", bare greetings),
   punctuation-only input and identity questions ("who are you?") get an
   instant canned reply. Zero model calls, zero search, zero latency.
2. **Decision gate**: the routing call carries a `useful` noul question. A
   message rated below 0.55 (new chat) or 0.35 (in a thread) ends with the
   instant reply instead of spending a writer call.

Both layers fail open: attachments always pass, a missing or failed decision
never blocks, and the deterministic gate only fires on exact noise.

## Evidence and citations

The web route searches once, ranks sources by host trust and freshness,
reads up to two pages, and compresses everything into numbered notes the
writer cites with `[n]`. The client renders the source strip from the
`search_results` event, so a Sources section the writer adds is stripped.
Deterministic checks verify every citation number has a matching source.
Image attachments are read by `lfm3-vl-2b` (with `lfm3-omni-2b` as an
automatic fallback), and file attachments travel as prompt blocks. Image
search and hero-image decisions are gone: v8 shows sources, not dossiers.

## Reasoning containment

The writer never plans or verifies itself, and its analysis never reaches
the user: a start gate holds the first sentence and suppresses meta
commentary before anything streams, a post-stream scrub removes stray meta
sentences, a trailing scrub removes compliance notes, and a draft that was
nothing but analysis is dropped rather than rescued.

## Files

- `server/lib/rocko/v8/kernel.ts` — orchestration
- `server/lib/rocko/v8/router.ts` — one decision call per turn (route + useful)
- `server/lib/rocko/v8/gate.ts` — deterministic prompt gate with instant replies
- `server/lib/rocko/v8/signals.ts` — conversation-aware signals and queries
- `server/lib/rocko/v8/evidence.ts` — web search, page reads and numbered notes
- `server/lib/rocko/v8/vision.ts` — image attachment reading
- `server/lib/rocko/v8/prompt.ts` — conversation-first writer prompt and whole-turn history
- `server/lib/rocko/v8/writer.ts` — streaming writer with reasoning containment
- `server/lib/rocko/v8/model.ts` — writer provider and model selection
- `server/lib/rocko/v8/text.ts` — deterministic output contract
- `server/lib/rocko/v8/guardrail.ts` + `safety.ts` — guardrails and output safety
- `server/lib/rocko/v8/utility.ts` — titles, routines and chat-config check
- `server/tests/rocko-v8.test.ts` — pipeline coverage

## Configuration

```bash
ROCKO_PIPELINE=v8
MISTRAL_API_KEY=
MISTRAL_BASE_URL=https://api.eu.mistral.ai
ROCKO_WRITER_MODEL=mistral-small-2603
ROCKO_PRICE_INPUT_PER_MTOK=0.165
ROCKO_PRICE_OUTPUT_PER_MTOK=0.66
ROCKO_VISION_MODEL=lfm3-vl-2b
ROCKO_VISION_MODEL_FALLBACK=lfm3-omni-2b
ROCKO_V8_ROUTE_TIMEOUT_MS=90000
ROCKO_V8_PLAN_TIMEOUT_MS=900
ROCKO_V8_SEARCH_WAIT_MS=3000
ROCKO_V8_SEARCH_TIMEOUT_MS=8000
ROCKO_V8_PAGE_FETCHES=2
ROCKO_V8_MAX_NOTES_CHARS=4000
ROCKO_V8_MAX_TOKENS=2048
ROCKO_V8_FOLLOW_UP_MAX_TOKENS=700
ROCKO_V8_HISTORY_CHARS=12000
```

The price defaults include the 1.1x regional upcharge Mistral bills on the
EU endpoint. `MISTRAL_BASE_URL=https://api.mistral.ai` switches back to the
global endpoint (standard pricing).
