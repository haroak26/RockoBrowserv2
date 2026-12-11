# Rocko v14.5: streaming v13-based loop, Liquid d1.2 decisions, artifact layer

Status: rollback (`ROCKO_PIPELINE=v14.5`). v15 is the current default; see
`rocko-v15-how-it-works.md`.

## What changed

v14.5 is a system refresh, not a connector patch. It returns to the v13
runtime and fixes the problems v14 introduced:

- No blocking planning brief, search prefetch or mandatory preflight.
- Clear direct and work turns start the Mistral stream immediately.
- Liquid `d1.2-ultra` is used only for real decisions on ambiguous or
  connector turns.
- No post-answer completeness or honesty rewrite. One final answer per turn.
- Static `Planning the turn` / `Working through it…` phases are gone.
- Commentary is user-facing, specific and streamed token-by-token.
- Connectors and artifacts are system layers, not app-specific branches.

## Turn flow

```
message
  ├─ deterministic utility gate
  ├─ optional Liquid d1.2 preflight (ambiguous or connector turns only)
  ├─ direct lane: Mistral streams immediately
  └─ work lane:
       ├─ Mistral streams commentary
       ├─ native tool calls stream live
       ├─ evidence guard forces search on current facts
       ├─ sandbox/code guard forces a real run
       ├─ continuation for cut-off answers
       └─ one final promotion
```

The first visible token arrives as soon as the model starts. There is no
separate planning wait on clear turns.

## Commentary

Before a tool round the model writes one or two natural sentences: what it is
checking, which source/file/action is involved, and why. If the model sends a
tool call without text, the harness generates a specific fallback from the
real arguments:

- `I’ll check the latest sources for “…” and compare what they say.`
- `I’ll read example.com to confirm the details.`
- `I’ll run npm test in the sandbox and check the output.`
- `I’ll start by creating a presentation in MagicSlides.`

No internal shorthand such as “connected app” or “tool”.

## Freshness

- Current facts must search before the final answer.
- The prompt carries the current date and forbids remembered years.
- Search queries with an old year are normalized to the current year unless
  the user asked about that year.
- If no source supports the current claim, the answer says so plainly.

## One final answer

- No completeness rewrite after the answer is shown.
- No honesty rewrite after the answer is shown.
- Cut-off answers are continued, never replaced.
- The chat UI receives one final promotion per turn.

## Connectors and artifacts

Connectors use a capability layer: resolve the tool, check the connection,
run it, and fall back to a connection card. Apps are not hardcoded into the
kernel.

Artifacts use a shared model:

```
Artifact
  kind · provider · previewUrl · editorUrl · nativeUrl · embedUrl
  importTarget · status · message · setup
```

Slides are the first artifact type:

1. Generate with MagicSlides using the user's content.
2. If Google Drive and Google Slides are connected, import the PPTX with
   Drive conversion into Google Slides.
3. If Google Slides or Drive is missing, preview the deck inside Rocko and
   show the exact connection card.
4. If MagicSlides is missing, show the MagicSlides connection card. Never
   fake generation.

The same artifact surface supports future docs, sheets, images and PDFs.

## UI

- The old static phase copy is removed. A quiet animated bar appears only
  until the first token.
- Streamed commentary is the primary progress display.
- Artifact preview card supports preview, open, import target and status.
- Connector setup card provides the connection action.
- Existing Rocko kit and tokens only.

## Config

See `docs/environment-variables.md`. Main knobs:

```bash
ROCKO_PIPELINE=v14.5
ROCKO_V14_5_MODEL=mistral-small-2603
ROCKO_V14_5_FALLBACK_MODEL=liquid/lfm2.5-24b-a2b
ROCKO_V14_5_DECISIONS=1
ROCKO_V14_5_PREFLIGHT=1
ROCKO_V14_5_DECISION_TIMEOUT_MS=900
ROCKO_V14_5_PREFLIGHT_TIMEOUT_MS=900
ROCKO_V14_5_SLIDES=1
```

`ROCKO_V14_5_SLIDES=0` disables the deterministic slides workflow. Set
`ROCKO_PIPELINE=v14` or `v13` to roll back.

## Files

- `server/lib/rocko/v14_5/kernel.ts` - v13-based streaming loop.
- `server/lib/rocko/v14_5/prompts.ts` - commentary, freshness and voice.
- `server/lib/rocko/v14_5/connectors.ts` - generic Composio capability helpers.
- `server/lib/rocko/v14_5/artifacts.ts` - artifact contracts.
- `server/lib/rocko/v14_5/slides.ts` - slides provider/destination/preview.
- `server/tests/rocko-v14-5.test.ts` - runtime and artifact tests.
- `scripts/e2e-rocko-v14-5.ts` - live e2e.
