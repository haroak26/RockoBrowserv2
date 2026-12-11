# RockBot: event-rendered agent harness

Status: default chat pipeline (`ROCKO_PIPELINE=rockbot`). v16 and older
pipelines remain server-selectable rollbacks.

## What it is

RockBot replaces the v16 task runtime with an event-rendered agent harness:

1. Clear-cut turns choose the lane locally; a Liquid decision model arbitrates
   ambiguous turns. If the decision model is unavailable, ambiguity falls back
   to agentic so tools and conversation context are never silently dropped.
2. DeepSeek V4.1 Flash (served through the Mistral endpoint) executes one
   outcome task at a time with native tool calling.
3. Every visible change is a typed event streamed to the chain UI. The
   planner's opening sentence, worker trace, and tool names stream as they are
   generated.
4. The final answer is a separate tools-off model call. It streams before
   verification and file delivery finish.

Code lives in `rockbot/` (harness) and
`client/src/pages/chat/rockbot/` (renderer). The wire contract is
`shared/rockbot/events.ts`.

## Architecture

```
client (RockBot reducer) <-- SSE events -- server route
                                            |
                                     rockbot/core/turn.ts
                                      |       |       |
                                   Router   Worker  Verifier
                                      |       |
                                ToolRegistry  ToolExecutor
                                      |       |
                          Daytona sandbox + Composio MCP + web tools
```

Cross-cutting pieces:

- `rockbot/events/`: append-only store + async event bus. Deltas are
  broadcast but not persisted.
- `rockbot/models/`: OpenAI-compatible streaming client (Mistral, Liquid,
  Ollama, OpenAI), tool-call assembly, retries, JSON fallback parser.
- `rockbot/tools/`: registry, schema validation, parallel/serial executor,
  timeouts, truncation with full-output spill files, built-in tools.
- `rockbot/context/`: token-budget fitting that keeps tool call/result
  pairs together.
- `rockbot/permissions/`: allow/ask/deny rules for sandbox, web and
  connected-app actions.
- `server/lib/rocko/rockbot/`: web adapter, gates, Composio/MCP bridge and
  Daytona sandbox (Cloudflare fallback).

## Turn lifecycle

```
turn_start                   (emitted before connector discovery)
commentary(opening)          streams from the planner's first tokens
plan                         (tasks in pending state)
task_status(running)  ┐
  thinking / thinking_delta  │ independent tasks start together
  tool_preview / tool_call   │ tool name appears before arguments finish
  tool_result                │
commentary(aside)            │ "Meanwhile, I'll ..."
task_status(running)  ┘
  thinking / tool rows       (each card shows its own live trace)
task_status(done|failed)     (as each task settles)
...
commentary(transition)       (before a dependent task starts)
verifier                     (parallel with the final answer for writes/files)
final_delta / final
turn_end
```

Independent tasks (no `depends_on`) run concurrently up to
`ROCKBOT_MAX_PARALLEL`. Parallel starts are limited to tasks whose tool hints
are read-only; writes and shell work run one task at a time so two cards never
mutate the same workspace or app state together. Dependent tasks wait for their
dependency and get a deterministic transition before their card. Tool calls
inside a task still run in parallel when independent; `bash` is serial with
everything and same-path writes conflict.

## Models

| Role | Default | Provider |
| --- | --- | --- |
| Router | worker model | Mistral (or an explicit chat-capable Liquid model) |
| Worker | `deepseek-v4-1-flash-1017` | Mistral (`MISTRAL_API_KEY`) |
| Fallback | `mistral-medium-3-5` | Mistral |
| Verifier | worker | Mistral |

Planning uses the worker model by default; `ROCKBOT_ROUTER_MODEL` can point at
another chat-capable model. `d1.2-ultra` is a system-one decision model and is
not used for chat planning. Override providers with `ROCKBOT_*_MODEL` /
`ROCKBOT_*_PROVIDER`; `liquid/`, `mistral/`, `ollama/` and `openai/` prefixes
are supported. For local
development, set `ROCKBOT_ROUTER_PROVIDER=ollama` and
`ROCKBOT_OLLAMA_BASE_URL=http://127.0.0.1:11434/v1`; the worker stays on the
Mistral endpoint.

## Lane routing

The quick lane is only for answers that need no tools, external data or
personal records. Local rules immediately choose agentic for connected apps,
files, URLs, delivery actions, the user's own purchases/orders/receipts/
bookings, domain-status questions and contextual app follow-ups; creative
writing, greetings, ordinary explanations and drafts stay quick. Anything
ambiguous is sent to the Liquid decision model with
`ROCKBOT_DECISION_TIMEOUT_MS` (default `900`). If that decision is unavailable,
an ambiguous quick result becomes agentic rather than silently dropping tools.
The latest turn is always considered together with recent user messages and
prior turn summaries, so follow-ups inherit the context they need. When local
rules clearly require outside data, the planner also receives a routing signal
so it plans tool work instead of answering from memory.

## Latency

Planning starts before connector/MCP discovery, user-style loading, attachment
sync, and sandbox warmup finish. The planning surface sees builtin tools and
known connector names; the full execution registry is awaited only before tasks
start. A sandbox marker is created on demand for plans that need sandbox writes
or attachments, so app/read-only turns do not cold-start the sandbox. On turns that name
a connected app, the planner waits briefly (up to 1.5s) to verify the user's
Composio connections, so it never labels an unconnected app as available.

Worker visible text streams into the task trace, and the active task card stays
expanded while it runs. Tool names appear as a preview as soon as the model
starts a call; the real tool row replaces the preview when arguments are
complete. Final answer deltas stream before verification and auto-delivery
finish. If verification finds a problem, the answer is marked partial and the
fix tasks run as a post-answer follow-up.

Each behavior has a kill switch: `ROCKBOT_STREAM_OPENING`,
`ROCKBOT_PARALLEL_PREFLIGHT`, `ROCKBOT_LIVE_WORKER_TRACE`,
`ROCKBOT_TOOL_PREVIEW`, and `ROCKBOT_PARALLEL_FINAL`.

## Images and attachments

Image attachments are read by the worker model before the answer. The harness
loads bytes from object storage, compresses them to a data URL and sends them
to the configured worker endpoint; it never asks the provider to fetch the app
attachment URL. Notes are cached per attachment and added to the planner,
worker, direct-answer and final-answer context.

The worker sees a manifest of current and earlier conversation attachments.
Simple image questions can be answered directly from the notes. For a specific
detail, crop or missing note, the worker calls `view_image`. It must not use
bash, Python, PIL, numpy, OpenCV or package installs to inspect an image.
Filenames are hints only; a brand is never inferred from color or filename
alone.

Image follow-ups stay on the agentic lane because the lane input includes
conversation attachment metadata. The worker still has the previous image notes
and can answer without re-reading when they are sufficient.

## Chat titles

The client sets a deterministic, attachment-aware fallback title as soon as a
chat starts. The title model runs only after the final answer, using the prompt,
attachment names and the reply. Generic one-word titles such as "image" are
rejected, and the attachment-aware fallback stays in place.

## Autonomy

RockBot is tuned to finish without checking in. It plans and executes in one
turn, picks reasonable defaults for non-blocking gaps, reads public web pages
without a prompt, remembers "allow for session" grants across turns, and
automatically replans when a task fails. It still asks before irreversible
connected-app actions (send/post/delete/pay) and destructive sandbox commands.
`ROCKBOT_AUTONOMY=balanced` restores the older, more cautious behaviour.

The verifier is skipped for read-only turns. It runs when a task produced
files, wrote to an app or file, ran a mutating command, or handed back
artifacts, so simple searches do not pay an extra model round.

## Tools

Built-ins: `bash`, `read`, `write`, `edit`, `glob`, `grep`, `web_search`,
`web_fetch`, `view_image`, `send_file`, `computer`, `todo`, `replan`,
`ask_user`, `tool_search`, `tool_load`.

`computer` controls a real Chrome desktop in Daytona. It runs its own
screenshot/action loop, shows a same-origin live preview in chat, and always
asks before starting. The VNC WebSocket is proxied through the app origin so
network filters that block the provider proxy do not break the preview. See
[rocko-computer.md](./rocko-computer.md).

Connected apps come from Composio through an MCP session. Composio's
search/schema/multi-execute meta-tools stay inside the adapter and never reach
the model. RockBot pre-discovers concrete tools for the turn (`gmail__send_email`,
`googlecalendar__create_event`) and keeps `tool_search` / `tool_load` as a
fallback for anything not preloaded. Schemas marked `hasFullSchema: false` are
hydrated through `COMPOSIO_GET_TOOL_SCHEMAS` before the model can load the
tool. Any send/post/delete/pay action goes through the permission gate.

Writes are guarded by semantic identity: updates/deletes are keyed by target,
creates by app + title + start/date, and sends by recipients + subject + body.
A successful write cannot be repeated, and a failed, timed-out or no-op write
requires a successful read before one final retry. This prevents duplicate
calendar events, emails and posts after an ambiguous provider response.
Bulk writes to different targets are never capped by total attempts. After
`ROCKBOT_LOOP_GUARD_AFTER` successful app writes, the next write batch asks the
router model whether the task should continue; it stops only for repeated
targets, consecutive failures or a clearly finished task, so a valid bulk job
is not cut off halfway.

The sandbox is Daytona (Cloudflare remains an explicit fallback; Docker is not available inside the hosted Node process).
Tools only see paths inside `ROCKBOT_WORKSPACE`; `/workspace` is mapped to it.
Commands run with a per-call timeout; cancelling a turn aborts them.

## UI

`RockbotTurnView` is a pure reducer over events. It keeps the calm trace
grammar of the old v16 UI, ported onto the new event contract:

- commentary, transitions and parallel "Meanwhile" asides are plain narrative
  lines between task rows, emitted before the card they introduce;
- independent tasks can show as running together, each with a white sheen
  across the active header, a live timer and its own trace;
- each task is an unboxed, collapsible trace row with step count and time;
  finished rows collapse automatically while the turn is still live;
- reasoning rows are always part of the trace, labelled "Thought for Ns",
  and stream a live "Thinking…" state while the model call is open;
- skipped or never-started tasks are hidden from the trace;
- tool rows use human labels ("Read report.md", "Search the web for …")
  rather than raw tool names, with output behind one click;
- permission and ask-user cards pause only their call;
- files become deliverable cards;
- the final answer streams below the chain.

No UI component imports v16 event shapes: the renderer only reads
`shared/rockbot/events.ts`.

The composer is unchanged; the chat page now sends to `/api/chat/rockbot`.

## Config

```bash
ROCKO_PIPELINE=rockbot
ROCKBOT_ROUTER_MODEL=deepseek-v4-1-flash-1017
# ROCKBOT_ROUTER_FAST_MODEL=mistral-small-2603
ROCKBOT_WORKER_MODEL=deepseek-v4-1-flash-1017
ROCKBOT_FALLBACK_MODEL=mistral-medium-3-5
ROCKBOT_DECISION_TIMEOUT_MS=900   # ambiguous lane arbitration
ROCKBOT_TOOL_MODE=native          # or json_fallback
ROCKBOT_THINKING=raw              # raw | summary | off
ROCKBOT_VERIFY=1
ROCKBOT_AUTONOMY=high         # high | balanced
ROCKBOT_MAX_TASKS=8
ROCKBOT_MAX_PARALLEL=3        # independent tasks at once (1-4)
ROCKBOT_WORKER_REASONING=high
ROCKBOT_WORKER_REASONING_EASY=low  # easy / read-only lookups
ROCKBOT_STREAM_OPENING=1
ROCKBOT_PARALLEL_PREFLIGHT=1
ROCKBOT_LIVE_WORKER_TRACE=1
ROCKBOT_TOOL_PREVIEW=1
ROCKBOT_PARALLEL_FINAL=1
ROCKBOT_IMAGE_VISION=1
ROCKBOT_IMAGE_CACHE_TTL_MS=1800000
ROCKBOT_IMAGE_READ_TIMEOUT_MS=10000
ROCKBOT_MAX_STEPS_PER_TASK=24
ROCKBOT_MAX_STEPS=60
ROCKBOT_MAX_WALL_MS=1200000
ROCKBOT_MAX_REPLANS=3
ROCKBOT_LOOP_GUARD_AFTER=4
ROCKBOT_MAX_CONSECUTIVE_FAILURES=3
ROCKBOT_WORKSPACE=/home/user/workspace
```

`ROCKBOT_UNATTENDED=1` turns every ask into a deny.

## Tests

```bash
npm run check
npm run test:rockbot
node --import tsx --test --test-force-exit server/tests/rockbot-pipeline.test.ts
```

Harness tests cover event persistence, router direct answers, fallback tool
parse, parallel tool execution order, parallel task execution, commentary
ordering, per-task durations, verifier gating, the full turn trace and the
client reducer (transition/aside placement, multiple running tasks, streaming
commentary, permission/input clearing).
