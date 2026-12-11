# Rocko v14: Mistral Small 4 executor, Liquid d1.2 decisions

Status: rollback (`ROCKO_PIPELINE=v14`). v14.5 is the current default; see
`rocko-v14-5-how-it-works.md`.

## Why v14 exists

v13 proved that one lean tool loop is the right shape, but it put GLM 5.3
Flash in the agentic seat. v14 moves the executor back to Mistral Small 4 and
puts every decision back on Liquid `d1.2-ultra`:

- **Mistral Small 4 executes.** It writes the answer and calls the tools.
- **Liquid d1.2 decides.** One batched decision call returns lane, depth,
  tool needs and MCP servers. A second d1.2 decision checks multi-part
  answers before delivery.
- **A small Mistral brief plans the text.** It runs alongside the decision
  call and extracts the opening note, task ledger and search queries.
- **Evidence starts before the loop.** The planned searches run before the
  executor's first round, so Mistral starts with numbered sources.
- **The harness is smaller.** One loop, gated tools, one repair pass and one
  continuation pass. No Honey path and no second decision-model vendor.

## Turn flow

```
message
  ├─ deterministic utility gate (identity, noise, date)
  ├─ Liquid d1.2 preflight (one call, 1.8s budget)
  │    lane · depth · tool needs · MCP ids
  ├─ Mistral micro-brief (parallel, 2s budget)
  │    opening note · task ledger · search queries · typo fixes
  ├─ direct lane
  │    └─ Mistral Small 4 writes and streams
  └─ work lane
       ├─ opening commentary note (from the planning brief)
       ├─ gate tool schemas to the plan
       ├─ connect only the selected MCP servers
       ├─ prefetch planned searches (up to 2, parallel)
       ├─ Mistral Small 4 loop (commentary + native tool calls)
       │    · one short commentary line before every tool round
       │    · skip repeated actions
       │    · run code after writing it
       │    · continue truncated answers
       ├─ Liquid d1.2 completeness check
       │    └─ one Mistral repair pass
       ├─ honesty rewrite if live facts produced no source
       └─ promote the final answer
```

The trace order is deliberate: plan, opening note, evidence step, executor
commentary and tools, then the final answer. `commentary_meta` marks tool
rounds so the UI can keep process notes separate from the answer.

## Personality

Rocko sounds like a sharp, friendly colleague: professional, calm and
slightly relaxed. It uses plain words and contractions. It never swears,
never insults the user, never calls them names and never flatters a weak
idea. If a plan will fail, Rocko says so directly, explains why, and offers a
better direction. The voice rules live in
`server/lib/rocko/shared/voice.ts` and are shared by v14 and v13.

## Mistral-specific safeguards

- Common tool-name slips are mapped to the exposed tool (`search_web` to
  `web_search`, `run_command` to `sandbox_exec`, and so on).
- Malformed tool arguments get a repaired JSON parse, then a clear re-emit
  instruction instead of a crashed round.
- An unknown tool returns the exact list of available tool names.
- The same action twice in a row is skipped and the executor is told to use
  the result already in context.
- Two failed action rounds trigger one different-approach nudge; a third
  stops the loop and forces a final answer.
- A write to a code file triggers a run-the-entry-point-or-tests nudge.
- A plan or promise is rejected as the final answer.
- Long tool outputs are compacted, keeping recent turns intact.
- `ROCKO_V14_REASONING=auto` spends reasoning effort `high` on the first
  complex work round only, then returns to `none`.

## Slides

When a user asks for a new deck, Rocko prefers **MagicSlides** through
Composio. The executor is told to call the MagicSlides generate tool with the
full content as the topic, set the slide count when given, and return the
editor link. Google Slides stays for opening, updating or sharing an existing
deck. If MagicSlides is missing, Rocko says the connection is not available
and points to Connectors instead of silently building the deck slide by
slide.

## Cost and latency

- Simple direct questions: one Mistral call, no decision call.
- Clear work turns: one Liquid preflight, a Mistral brief in parallel,
  optional prefetched searches, then Mistral rounds.
- Multi-part work: one Liquid completeness check and at most one Mistral
  repair call.
- `metrics.usageByStage` shows `decisions`, `executor`, `repair` and
  `fallback` costs separately.

## Configuration

All knobs are listed in `docs/environment-variables.md`. The important ones:

```bash
ROCKO_PIPELINE=v14
ROCKO_V14_MODEL=mistral-small-2603
ROCKO_V14_FALLBACK_MODEL=liquid/lfm2.5-24b-a2b
ROCKO_V14_BRIEF_MODEL=mistral/mistral-small-2603
ROCKO_V14_REASONING=auto
ROCKO_V14_DECISIONS=1
ROCKO_V14_DECISION_TIMEOUT_MS=1500
ROCKO_V14_PREFLIGHT_TIMEOUT_MS=1800
ROCKO_V14_PREFETCH=1
ROCKO_V14_PREFETCH_MAX=2
ROCKO_V14_CRITIC=1
ROCKO_V14_TOOL_GATING=1
```

Set `ROCKO_V14_DECISIONS=0` to run the same loop with deterministic routing
only. Set `ROCKO_PIPELINE=v13` to return to the previous harness.

## Files

- `server/lib/rocko/v14/config.ts` - budgets and model defaults.
- `server/lib/rocko/v14/prompts.ts` - short Mistral executor prompts.
- `server/lib/rocko/v14/brief.ts` - Mistral planning brief (tasks, queries, opening note).
- `server/lib/rocko/v14/kernel.ts` - direct lane, work loop and guards.
- `server/lib/rocko/v11/engine/decisions.ts` - Liquid d1.2 route, preflight,
  MCP server selection and completeness checks.
- `server/tests/rocko-v14.test.ts` - routing, prefetch, commentary ordering,
  tool alias, completeness repair, sandbox, slides detection and gating.
