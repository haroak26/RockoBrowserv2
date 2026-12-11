# Rocko v15: one live loop

Status: default pipeline (`ROCKO_PIPELINE=v15`). v14.5, v14 and v13 remain
selectable rollbacks.

## Why v15 exists

v13 was the right shape: one streaming tool loop with commentary before tool
rounds. v14 added real features (Liquid decisions, tool gating, connectors,
artifacts/slides, evidence and code-run guards) but also added work that did
not pay for itself: a planning brief, search prefetch, a mandatory preflight,
a completeness rewrite and an honesty rewrite. v14.5 removed some of that, but
the work lane still streamed the final answer as commentary and promoted it
after the turn, so the answer only appeared complete at the end.

v15 is a clean rebuild of the loop around two rules:

1. **The final answer streams live.** Every model delta lands in the answer
   area as it arrives. If the round turns out to call tools, that text is
   demoted to commentary with `answer_reset` and the tool rows appear below
   it.
2. **The harness does only work the turn needs.** One decision call at most.
   No brief, no prefetch, no completeness pass, no late rewrite. Tool schemas
   are gated to the turn.

## What is new in the self-contained v15 framework

v15 no longer imports the v11/v12/v13/v14 engine or the v14.5 artifact
modules. Every runtime piece it uses lives under `server/lib/rocko/v15/`:
types, model client, decisions, tools, classifier, hygiene, media, usage,
gate, MCP selection, Composio helpers, artifacts, slides, workspace and the
kernel. Rollback pipelines remain available, but v15 has no dependency on
them.

### Conversation workspace and files

- Uploaded files and images are copied into the user's E2B workspace at
  `/home/user/rocko/files/<turn>-<id>-<name>`.
- Only a compact `CONVERSATION FILES` manifest is sent to the model. File
  contents and image bytes are not resent on every turn.
- When earlier files exist, the Liquid preflight answers a per-file relevance
  question. Only the selected files are hydrated for that turn; everything
  else stays one tool call away.
- `list_attachments`, `view_image` and `inspect_file` are the file tools.
- `view_image` returns the actual image to Mistral, Claude-style. It supports
  crop and zoom. There is no weak Liquid vision pre-pass, which is what caused
  the Apple-logo-as-Discord misread.

### Skills are capabilities

- Skills are stored on the account (`GET/PUT /api/me/skills`) and cached in
  localStorage. Chat, project chats and routines read the same store.
- The model sees skill names and one-line descriptions, then calls
  `use_skill` to load the full instructions and attachment paths. This keeps
  skill text out of context until it is needed.
- `list_skills` is available when the user has saved skills.

### Search breadth

- `web_search` accepts `max_results` (1-10).
- The default is 5. The preflight can choose `quick` (3), `standard` (5) or
  `deep` (10). The model can override per call.
- Parallel is never asked for 10 results unless the turn actually needs them.

### Connector truth

- Composio envelopes are parsed per action. `successful: true` with
  `error_count > 0`, a missing response or no write postcondition is a failed
  action, not a success.
- The UI only shows a completed label after a verified result. Failed actions
  show an error row.
- Missing required fields (for example a calendar date or title) stop the turn
  with one question. The harness does not continue on its own.
- Missing app connections emit a connector card before the loop.
- Calendar actions include the browser timezone and current date in the prompt.

### UI status

- The empty grey pulse is gone. The UI now shows a collapsed trace-style
  `Working on it` row until the first real event.
- The final answer still streams live.
- Connector cards continue the turn after the user connects an app, matching
  the MCP card.
- Stopping a turn keeps its trace and artifact parts.

## Turn flow

```
message
  ├─ deterministic utility gate (identity, noise, date, capability)
  ├─ optional Liquid d1.2 preflight
  │    only on ambiguous turns or when connectors are connected
  │    answers: lane · depth · search · sandbox · apps · MCP ids
  ├─ direct lane
  │    └─ Mistral Small 4 streams the answer as `content`
  └─ work lane
       ├─ plan event before any tool setup
       ├─ connect only the selected MCP servers
       ├─ gate tool schemas to the turn
       ├─ slide request: deterministic MagicSlides artifact workflow
       └─ live tool loop
            ├─ text deltas stream as `content`
            ├─ if the round has tool calls:
            │    answer_reset -> commentary -> commentary_meta
            ├─ tool/search/terminal events stream live
            ├─ evidence, code-run, promise, repeat and failure guards
            └─ final round streams the answer as `content` and keeps it
```

The event order is what makes the UI feel live:

| Event | Meaning |
| --- | --- |
| `plan` | Lane, depth, decision source and search budget, before setup |
| `content` | Text for the answer area, streamed immediately |
| `answer_reset` | Remove streamed text because the round called a tool or the answer is being redone |
| `commentary` / `commentary_meta` | Turn text into a progress note above its tool rows |
| `search_*`, `tool_*`, `terminal` | Live tool rows |
| `replace` | Only when cleanup (`cleanAnswer`, citation order, typo fixes, date normalisation) materially changes already-streamed text |
| `artifact`, `connector_setup` | Slides delivery and connection cards |
| `done` | Usage, turns, duration and impact |

There is no `promote_commentary` in v15. The final answer is never a
commentary part that gets promoted afterwards.

## Lanes

- **Direct:** clear chat, explanations, writing and simple questions. One
  Mistral call, zero decision calls, text streams immediately.
- **Work:** live facts, attachments, code, sandbox actions, connectors, deep
  research, multi-part tasks and slide requests. One loop, tool rows as they
  happen, live final answer.

## Decisions

`createTurnDecisionClient(...).preflight(...)` is the only decision call. It
runs when the turn is ambiguous or connectors are involved. It returns lane,
depth, search/sandbox/apps needs and selected MCP server ids. The timeout is
900 ms by default. A failed or slow decision falls back to the deterministic
route, never blocks the answer, and never triggers a second decision call.

## Guards

- Current-facts answers must search once before they are accepted.
- Code written to a code file must be run before the answer is accepted.
- A promise or a reasoning draft is demoted and nudged once.
- The same tool round is skipped and nudged; a third repeat forces the final
  answer.
- Two failed tool rounds trigger one different-approach nudge.
- Cut-off answers are continued, never replaced.
- If live facts were required and no source exists, a single `notice` says
  current specifics could not be verified.

## Connectors and artifacts

Connectors and slides live in `server/lib/rocko/v15/` (`connectors.ts`,
`artifacts.ts`, `slides.ts`, `composio-result.ts`). The layer resolves the
Composio tool, checks the connection, validates the action result, falls back
to a connection card, and emits artifact updates for preview and Google Slides
import. When a slide artifact later gains a setup requirement, the artifact is
re-emitted so the rendered card updates.

## UI contract

- `server/lib/rocko/shared/events.ts` re-exports `shared/rocko-events.ts`.
- `client/src/pages/chat/marco-stream.ts` parses that same union, so the
  client and server cannot drift.
- `server/tests/rocko-stream-contract.test.ts` drives the real client parser
  with scripted SSE, including split frames, commentary demotion and live
  final content.
- Live MCP blocks now continue the turn (`continueAfterMcp`).
- Retry keeps the original attachments and Deep Research flag.
- The plan route is `web` only when a search tool is actually available.

## Config

See `docs/environment-variables.md`. Main knobs:

```bash
ROCKO_PIPELINE=v15
ROCKO_V15_MODEL=mistral-small-2603
ROCKO_V15_FALLBACK_MODEL=liquid/lfm2.5-24b-a2b
ROCKO_V15_DECISIONS=1
ROCKO_V15_PREFLIGHT=1
ROCKO_V15_PREFLIGHT_TIMEOUT_MS=900
ROCKO_V15_DECISION_TIMEOUT_MS=900
ROCKO_V15_TOOL_GATING=1
ROCKO_V15_SLIDES=1
```

Set `ROCKO_PIPELINE=v14.5` or `v13` to roll back.

## Files

All v15 runtime modules are under `server/lib/rocko/v15/`:

- `kernel.ts` - the live loop.
- `prompts.ts` - voice, commentary, evidence, files, skills and answer rules.
- `config.ts` - v15 knobs.
- `types.ts`, `model.ts`, `decisions.ts`, `tools.ts`, `classify.ts`,
  `hygiene.ts`, `media.ts`, `usage.ts`, `gate.ts`, `mcp-select.ts`,
  `impact.ts`, `composio-trace.ts`, `composio-result.ts`, `connectors.ts`,
  `artifacts.ts`, `slides.ts`, `workspace.ts`.
- `shared/rocko-events.ts` - the one wire-event contract.
- `server/tests/rocko-v15.test.ts` - runtime and live-streaming tests.
- `server/tests/rocko-v15-capabilities.test.ts` - files, images, skills,
  search and Composio result tests.
- `server/tests/rocko-stream-contract.test.ts` - client parser contract test.
