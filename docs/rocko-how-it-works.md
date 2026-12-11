# Rocko: how it works, and where the harness and UI are not connected

> **2026-11-23:** RockBot is now the default chat pipeline. See
> [`rockbot-how-it-works.md`](./rockbot-how-it-works.md) for the new event
> harness and chain UI. This document describes the v16 runtime kept as a
> server-selectable rollback.

Status: v16 rollback reference. Default chat pipeline: `rockbot`.
This is the plain-English map of the whole feature, followed by the concrete
places where the backend harness and the chat UI do not line up yet.

Quick verdict up front:

- The harness and UI **share one event contract** (`shared/rocko-events.ts`),
  and every event v15 emits is parsed by the browser.
- The contract has a real client-parser test, and v15 streams the final
  answer live instead of promoting commentary after the turn.
- The main integration defects from the v14.5 audit are fixed. Remaining
  idle UI components belong to older pipelines and stay dormant by design.
  The detailed list is in [section 7](#7-what-is-currently-broken).

---

## 1. The 30-second version

Rocko is a chat assistant inside the product at `/chat`. A turn looks like
this:

```
Browser (ChatPage)
   |  POST /api/chat/v16  (messages, attachments, skills, deep-research)
   v
Express route (server/routes/chat.ts)
   |  wraps the response as Server-Sent Events (SSE)
   v
Pipeline selector (server/lib/rocko/index.ts)
   |  ROCKO_PIPELINE defaults to v16
   v
v16 kernel (server/lib/rocko/v16/kernel.ts)
   |  direct lane: one tools-off answer
   |  work lane: plan tasks, run steps, close tasks, then answer
   |  calls DeepSeek V4.1 Flash (primary) or Mistral Medium 3.5 (fallback)
   |  calls the generic capability broker (built-ins, MCP, Composio,
   |                skills, projects)
   |  emits typed v16 events over SSE
   v
Browser SSE parser (client/src/pages/chat/v16/useTurnStream.ts)
   |  turns each event into a reducer action
   v
Turn reducer (client/src/pages/chat/v16/turnMachine.ts)
   |  builds tasks, steps, commentary, reasoning, cards and the answer
   v
React components (TraceGroup, MarkdownText, ArtifactCard,
                  ConnectorSetupCard, McpConnectBlock, ...)
```

One sentence: **the harness tells a story through events, and the UI is a
story renderer.** The story format is the integration.

---

## 2. The moving parts

| Layer | File | What it does |
| --- | --- | --- |
| Chat page | `client/src/pages/chat/ChatPage.tsx` | Shell, state, streaming, message rendering, persistence |
| SSE client | `client/src/pages/chat/marco-stream.ts` | Parses `data: {...}` frames and calls handlers |
| Chat types | `client/src/pages/chat/chat-data.ts` | Client message/part/artifact types and local storage |
| API route | `server/routes/chat.ts` | Rate limits, auth context, attachments, MCP detection, SSE |
| Pipeline selector | `server/lib/rocko/index.ts` | Maps `ROCKO_PIPELINE` to a pipeline. Default `v15` |
| Current kernel | `server/lib/rocko/v15/kernel.ts` | The live loop, lanes, guards, tools, final answer |
| Prompts | `server/lib/rocko/v15/prompts.ts` | Voice, commentary rules, evidence rules |
| Slides | `server/lib/rocko/v15/slides.ts` | MagicSlides -> Google Slides artifact workflow |
| Connector helpers | `server/lib/rocko/v15/connectors.ts` | Generic Composio search/execute/connect helpers with verified results |
| Wire event types | `shared/rocko-events.ts` | One event union for server and client |
| Tools | `server/lib/rocko/v15/tools.ts` | Search, read page, calculator, sandbox, files, images, skills, MCP |
| Sandbox | `server/lib/sandbox/daytona.ts` | Daytona execution per user |
| Durable file mirror | `server/lib/rocko-code/file-store.ts` + `server/lib/rocko-code/workspace-files.ts` | Workspace files in Postgres; the sandbox is compute, not storage |
| Model client | `server/lib/liquid.ts` | Liquid and Mistral calls |
| Chat sync | `client/src/pages/chat/chat-sync.ts` + `server/routes/rocko-chats.ts` | Full chat JSON stored per user |

Rollback pipelines still exist: `v14.5`, `v14`, `v13`, `v12`, `v11`, `v10`, `v9`,
`v8.5`, `v8`, `v7.5`, `v7`, `v6`, `v4`, `v3`. See
`docs/rocko-v15-how-it-works.md`, `docs/rocko-v14-5-how-it-works.md`,
`docs/rocko-v14-how-it-works.md`, and `docs/rocko-v13-how-it-works.md` for
their details.

---

## 3. What happens to one message

1. **Composer.** The user types, optionally adds files, picks "Deep Research",
   or mentions a site. `ChatComposer` calls `ChatPage.sendMessage`.
2. **Local checks.** `ChatPage` blocks obviously sensitive content, can use an
   on-device model when enabled, and otherwise uploads attachments.
3. **Request.** `POST /api/chat` sends recent messages plus `attachments`,
   `skills`, and `researchMode`. The route validates the body, applies rate
   limits, and starts an SSE response.
4. **Pipeline choice.** `selectedPipelineId()` returns `v15` unless
   `ROCKO_PIPELINE` says otherwise.
5. **Input preparation.** The kernel fixes typos, normalizes dates, builds
   attachment text, inlines images, and gets vision notes when Liquid is
   configured.
6. **Utility gates.** Identity questions, date questions, capability
   questions, low-signal messages, and prompt-injection attempts get instant
   replies without a model call.
7. **Intent.** Heuristics choose `direct` or `work`. On ambiguous turns and
   turns involving connected apps, a Liquid `d1.2` preflight can override lane
   and depth. "Create a deck" also sets the slides path.
8. **Tools.** The kernel exposes only what the turn can use: search, page
   reads, sandbox, MCP servers, Composio tools. This is "tool gating".
9. **Direct lane.** Mistral Small 4 streams the answer. The kernel cleans it,
   fixes known typos, and sends one final `replace` only when the cleaned text
   differs.
10. **Work lane.** Mistral streams user-facing commentary, calls tools, gets
    results back, and repeats. The kernel emits `search_*`, `tool_*`, and
    `terminal` events. Guards force evidence, force code to actually run,
    reject plans/promises, and stop repeated actions.
11. **Final answer.** Every model delta streams as `content`. If a round
    calls tools, that text is demoted with `answer_reset` and re-emitted as
    commentary. The final answer stays in the answer area and is never
    promoted after the turn. Truncated answers are continued, not replaced.
12. **Slides.** A slide request runs a deterministic artifact workflow before
    the loop: MagicSlides generates, Google Drive may import into Google
    Slides, and the UI gets `artifact` and `connector_setup` events.
13. **Done.** The kernel sends `done` with usage, turns, duration, and impact
    metrics. The client finalizes the streaming message, saves it locally and
    on the server, and generates a title.

---

## 4. Direct lane vs work lane

| | Direct lane | Work lane |
| --- | --- | --- |
| When | Chat, simple explanation, writing with no tools needed | Research, attachments, code, sandbox, connectors, multi-step tasks, Deep Research |
| Model calls | Usually one Mistral call | Tool rounds, then a live final answer |
| Events | `plan`, `content`, `replace`, `done` | `plan`, `content`, `answer_reset`, `commentary`, `commentary_meta`, `search_*`, `tool_*`, `terminal`, `replace`, `notice`, `done` |
| UI experience | Text streams immediately | Text streams immediately; tool-round text is demoted to commentary when tools are called, and the final answer keeps streaming in place |
| Failure | Retried once, then a Liquid fallback writer | Retried, nudged, loop-guarded, then a Liquid fallback writer |

Important: the work lane streams every model delta as `content`. If that
round also calls tools, the harness sends `answer_reset` and re-emits the text
as commentary above the tool rows. The final answer is never promoted from
commentary after the turn.

---

## 5. The event contract (what the harness sends, what the UI does)

Every frame is `data: <json>\n\n`; comments such as `: ping` are heartbeats.

| Event | Emitted by `v15`? | Client handler | UI result |
| --- | --- | --- | --- |
| `plan` | Yes, once per turn | `onPlan` -> `applyPlan` | Stored as a `decision` part, then mostly ignored by the flow renderer |
| `commentary` | Yes, fallback when the model calls a tool without text | `onCommentary` -> `applyCommentary` | Markdown text above the final answer |
| `commentary_delta` | Yes, streamed | `onCommentaryDelta` -> buffered deltas | Same, typed live |
| `commentary_meta` | Yes, marks tool rounds | `onCommentaryMeta` | Marks process notes so short progress lines can be trimmed after the turn |
| `promote_commentary` | **No** (older pipelines only) | `onPromoteCommentary` | Converts matching commentary into the answer |
| `content` | Yes, every round | `onContent` | Streamed answer text, immediately live |
| `replace` | Rare, only when cleanup changes streamed text | `onReplace` | Replaces the last content part |
| `reasoning` | Only when `ROCKO_V14_5_SHOW_REASONING=1` | `onReasoningDelta` | Reasoning trace |
| `search_started` / `search_results` / `search_error` | Yes | `startSearch` / `finishSearch` | Search row with sources |
| `tool_started` / `tool_result` | Yes | `startTool` / `finishTool` | Tool row with status/summary |
| `terminal` | Yes, sandbox | `applyTerminal` | Terminal panel inside the tool row |
| `notice` | Yes, e.g. no live sources | `applyNotice` | Notice bar |
| `artifact` | Yes, slides | `applyArtifact` | `ArtifactCard` (preview/open/status) |
| `connector_setup` | Yes, slides | `applyConnectorSetup` | `ConnectorSetupCard` (connect action) |
| `done` | Yes | `applyDone` | Usage/impact footer |
| `error` | Yes | thrown as `MarcoRequestError` | Error state or safety block |
| `phase` | **No** | `applyPhase` stores `reply.phase` | Idle under v15 |
| `verification` | **No** | `applyVerification` | `VerificationCard`, only used by older pipelines or repair |
| `triage_started` / `triage_agent` / `triage_done` | **No** | `applyTriage*` | Triage trace, idle under `v15` |
| `activity` | **No** | `applyActivity` | Activity rows, idle under `v15` |
| `answer_reset` | Yes, when a tool round demotes streamed text | `applyAnswerReset` | Clears content before commentary/tool rows |
| `research_decision` | **No** | `applyResearchDecision` | Client-only legacy type, absent from the server union |
| `mcp_setup` | Only from the route when a server is missing | `startMcpSetup` | `McpConnectBlock` |

The real client parser is now covered by
`server/tests/rocko-stream-contract.test.ts`, including split SSE frames,
commentary demotion and live final content. The pipe and the meaning both
arrive.

---

## 6. What is working

- Direct answers stream and finish with a clean final text.
- The work lane streams useful commentary, not generic "planning" labels.
- Search, page reads, sandbox commands, and MCP/Composio tools render as trace
  rows.
- Slides produce a real artifact card and, when needed, a connector setup card.
- The final answer streams live and is never promoted from commentary.
- Guards exist for evidence, sandbox execution, repeated actions, failed
  rounds, promises, and cut-off answers.
- Rollbacks are available through `ROCKO_PIPELINE`.
- `npm run check` passes.
- `node --import tsx --test server/tests/rocko-v15.test.ts` passes.
- `node --import tsx --test server/tests/rocko-stream-contract.test.ts` passes.

---

## 7. What changed in v15

### 7.1 Fixed in v15

| # | Was | Now |
| --- | --- | --- |
| 1 | Work-lane answers only appeared after a final `promote_commentary` | Every model delta streams as `content`; a round that calls tools is demoted with `answer_reset`, and the final answer keeps its live place |
| 2 | Two hand-written event unions could drift | `shared/rocko-events.ts` is the one union; the server re-exports it and the client parser imports it |
| 3 | No test drove the browser parser | `server/tests/rocko-stream-contract.test.ts` drives the real parser with scripted SSE, split frames, demotion and live content |
| 4 | Work plans claimed `route: "web"` without a search tool | `plan.route` is `web` only when search is actually available |
| 5 | Slide artifacts gained setup after the last artifact event | The artifact is re-emitted after setup changes |
| 6 | A live MCP block could not continue the turn | `StreamingRow` receives `onMcpConnected` and continues the turn |
| 7 | Retry dropped attachments and Deep Research | User turns store both, and retry replays them |
| 8 | Stopping after an artifact lost the card | Stopped messages keep non-text parts |
| 9 | `dist` could lag behind the source | Rebuild before deploy (`npm run build`) |

Known remaining limits (intentional or low value):

- The request still infers Composio connections from message text; ChatPage
  does not send an explicit `connectors` list.
- `phase`, triage, activity, verification and non-slide artifact kinds stay
  idle because v15 does not emit them.
- A provider that ignores `toolChoice: auto` and emits text plus calls in the
  same round can cause a brief answer-area flash before demotion.

### 7.2 Built but idle under the default pipeline

These components exist and stay idle because `v15` does not send their
events:

- `VerificationCard` (`ChatPage.tsx:1143`) and `fixVerification`
- Triage state and handlers (`applyTriageStart`, `applyTriageAgent`,
  `applyTriageDone`)
- Activity rows (`applyActivity`)
- `research_decision` (legacy event; kept in the shared union)
- `phase` status (`applyPhase`)
- `patch` and `format` handlers (not emitted by `v15`)
- Artifact kinds other than slides (`document`, `sheet`, `image`, `pdf`) are
  typed in both client and server but no producer exists

This is the strongest explanation for "the UI components are there but not
working together": a large part of the UI is written for the older, richer
pipelines.

### 7.3 Contract and ordering risks

- **One event union.** `shared/rocko-events.ts` is imported by both the
  server (`server/lib/rocko/shared/events.ts` re-exports it) and the client
  parser, so the two sides cannot drift.
- **The plan is emitted before setup.** v15 writes `plan` before MCP selection,
  sandbox warm-up and the slides workflow.
- **Artifact and commentary order.** The success path writes `artifact`
  (`generating`) before the explanation. It works, but the card appears before
  the commentary.
- **Content merging at finalize.** `finalizeStream` merges multiple content
  parts into the last content position. A future artifact between two content
  streams would move the text after it.
- **No explicit continuation event.** MCP connect replays the original turn;
  there is no "continue from where you stopped" event.

---

## 8. What is left

1. **Show lane/task in the trace header.** The plan already carries `lane`,
   `task` and `searchBudget`; the UI mostly ignores them.
2. **Connector state.** Either send the connected toolkit list from ChatPage
   or remove `connectors` from the request schema.
3. **Verification story.** v15 does not emit `verification`, so `Fix answer`
   stays hidden for v15 turns.
4. **Non-slide artifacts.** Keep the types; add producers only when docs,
   sheets or images exist.
5. **UI state gallery.** Add the missing part states to `/design`.
6. **Pipeline debug panel.** A flag that prints raw event types per turn would
   make future harness/UI mismatches obvious.

## 9. How to verify the current state

```bash
# Type check (passes today)
npm run check

# v15 runtime tests
node --import tsx --test server/tests/rocko-v15.test.ts

# Client SSE contract test
node --import tsx --test server/tests/rocko-stream-contract.test.ts

# Live end-to-end harness run (needs MISTRAL_API_KEY, LIQUID_API_KEY,
# PARALLEL_API_KEY)
npm run e2e:rocko:v14.5
```

Manual `/chat` checklist:

1. Ask a simple question. Text should stream immediately.
2. Ask something current. Text should stream immediately; if the round calls
   a tool, it should move to a progress note before the search row appears.
3. Ask for code. A terminal/tool row should appear and the answer should
   reference the run.
4. Ask for a deck with no connectors. A `Connection needed` card and an
   artifact card should both appear, and the answer should say what to connect.
5. Stop a turn mid-way. The stopped state should still show any artifact that
   already arrived.
6. Reload the page. Saved parts, artifacts, and notices should still render.

---

## 10. File map for debugging

| Symptom | Look at |
| --- | --- |
| Nothing appears until the answer | `server/lib/rocko/v15/kernel.ts` (`finishPlan`, `collectRound`), `ChatPage.tsx` (`StreamingRow`) |
| Answer appears twice | legacy `promote_commentary` + `finalizeStream` content merge |
| Answer disappears | `applyAnswerReset`, `applyReplace`, `finalizeStream` fallback |
| Tool row stuck on "Running" | `kernel.ts` `toolContext.emit`, `finishTool` in `ChatPage.tsx` |
| Artifact card missing setup | `slides.ts` (`artifact.setup`), `ArtifactCard` |
| Connect card does nothing | `ConnectorSetupCard`, `McpConnectBlock`, `applyMcpConnected` wiring |
| Old behavior in production | `dist/` build age, `ROCKO_PIPELINE` env |
| Wrong pipeline | `server/lib/rocko/index.ts` `selectedPipelineId` |

---

## 11. TL;DR for the team

v15 makes the harness and UI share one contract and one live story.

- The final answer streams live, and tool-round text is demoted cleanly.
- The event union is shared and the client parser has a contract test.
- Retry, live MCP continuation, slide setup re-emission and stopped artifacts
  are fixed.
- What remains is polish: show the plan fields, decide the connector request
  shape, and hide idle UI affordances for pipelines that never emit them.
