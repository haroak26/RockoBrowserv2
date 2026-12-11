# Rocko v16: tasks, commentary, final answer

Status: default pipeline (`ROCKO_PIPELINE=v16`). The visible chat runs the v16
client and event contract. v15 and older pipelines remain server-selectable
rollbacks; `/chat/legacy` keeps the old client UI hidden.

## Why v16 exists

v15 was one streaming loop that demoted streamed answer text to commentary
whenever a round called a tool. That made the answer's location depend on text
heuristics: `answer_reset`, `promote_commentary`, and client-side flow
building.

v16 replaces inference with structure:

1. A work turn plans 1–8 user-meaningful **tasks** before any capability runs.
2. Each task executes as ordered **steps** with native reasoning between them.
3. The model closes every task explicitly (`task_complete`); the harness
   validates the close.
4. Short **commentary** may appear between tasks.
5. The **final answer** is a separate tools-off model call after every task is
   closed.

The UI renders events. It does not parse text or infer task boundaries.

## Turn shape

```
plan
  -> task 1   (steps + reasoning)
  -> commentary
  -> task 2   (steps + reasoning)
  -> commentary
  -> ...
  -> final answer
```

A direct turn skips tasks: optional reasoning, then one answer.

## Runtime layout

```
server/lib/rocko/v16/
  config.ts           env, model ids, budgets, reasoning mapping
  model.ts            phase-aware model client, usage and pricing
  classify.ts         deterministic direct/work lane choice
  prompts.ts          phase prompts and context block
  kernel.ts           direct lane, plan round, work loop, answer phase
  claim-verifier.ts   strips unsupported created/sent/updated claims
  display.ts          display and reasoning sanitizers
  gates.ts            confirmation and input gates
  workspace.ts        attachment workspace manifest
  tasks/              plan schemas, lifecycle and validation
  capabilities/       generic broker, policy, schema, evidence, sources
```

Capabilities are discovered from built-ins, user MCP servers, Composio
schemas, skills and project files. The broker assigns clean model aliases,
validates arguments, classifies risk, gates risky writes, extracts evidence
and never exposes Composio meta-tools. There are no app-specific workflow
modules.

After discovery, the work model selects the minimum set of actions for each
planned task from a clean catalog. This selector sees the recent conversation
and resolves references such as “they”, “the event” or “the reply” to the app
that owns that context. It is semantic: words that describe the subject of a
task (“an event about the presentation”) do not select slide tools; only an
explicit slide operation does. App intent detection is also verb/object based,
not bare keyword matching, so app tools are not attached to unrelated
requests. The selector runs once per turn and is skipped when the turn has no
app actions.

Short contextual follow-ups such as “did they respond” are routed with the
conversation in view rather than the latest sentence alone. A small router
model runs only for ambiguous direct-looking follow-ups when connected apps
exist; the deterministic classifier also recognizes app-related references.
Connected app names are included in every prompt context, so Rocko does not
claim it lacks access while an app is connected.

Writes are protected by a per-turn action ledger. An identical write is never
executed twice blindly; ambiguous results must be verified with a read action
first. Identical reads are reused within a turn (invalidated by writes) so the
UI does not show duplicate read steps. Tasks cannot close as done without at
least one action, and recipient claims require recipient evidence.

## Model calls

| Phase | Tools exposed | Tool choice | Reasoning | Output |
| --- | --- | --- | --- | --- |
| Direct answer | none | none | `none`/`low` | `answer.*` |
| Task plan | `task_plan` only | forced named function | `low` | `tasks.planned` |
| Work round | `task_complete`, `task_add`, shortlist | `auto` | `high` | task/step/commentary/reasoning |
| Final answer | none | none | `low` | `answer.*` |

Primary: `deepseek-v4-1-flash-1017`. Fallback: `mistral-medium-3-5`. DeepSeek
does not accept `medium`; it maps to `high`. Fallback emits a
`model.fallback` notice. The final answer call has tools disabled, which is
what guarantees answer separation.

## Tasks

- Titles are outcomes (“Find the event on your calendar”), never raw tool
  names, slugs or JSON.
- Plan is capped, deduplicated and sanitized. A failed plan is retried once,
  then synthesized into one task with a `plan.fallback` notice.
- Tasks execute sequentially in v1. Each capability call is one step inside
  exactly one task.
- Every task closes as `done`, `error`, `skipped` or `cancelled` with a
  summary. A task cannot close `done` while it is waiting on confirmation or
  input, while a step is still running, or while a write has no evidence.
- Steps carry server-generated present/past-tense titles and evidence. Raw
  tool names and JSON never reach a display field.
- Budgets: steps and rounds per task, capability calls per turn, two nudges
  before a task closes as `no_progress`.

## Commentary and reasoning

- Work-phase assistant content is commentary, capped and sanitized. It is
  never the final answer and never duplicates it.
- `task_complete.handoff` emits one short commentary block after the task.
- Native reasoning is captured per model round, scoped to planning, a task
  (optionally after a step), or the answer, and hidden behind “Show
  reasoning”.
- Reasoning is never sent back to the model.

## Confirmation and input

- `write_external` and `destructive` capabilities pause the task with
  `action.confirmation_required`.
- Missing required fields pause the task with `input.required` and schema-
  derived labels and types.
- Approve, reject or submit resumes the same task and the same SSE stream.
  Timeouts fail the step honestly and the final answer says so.

## Event contract and UI

`shared/rocko-v16/events.ts` is the wire contract for server and client. Every
event has a `seq`. The client reducer (`client/src/pages/chat/v16/`) is pure
and replay-idempotent. It produces:

- a work block containing tasks and commentary in event order,
- per-task reasoning and steps,
- a pending confirmation or input card,
- one answer block that is always separate and last.

Completed work is collapsed by default and expandable. The work block header
uses “Planning the work”, “Working on task N of M”, “Worked for Xs · N tasks”,
and appends “· fallback” when the backup model ran. The UI has no
`buildMessageFlow`, no commentary heuristics and no task-title guessing.

Turns are stored in the existing chat blob as `message.v16` with the event
log and final answer. Replay uses the same reducer. Logs are capped at 2 MB by
trimming reasoning deltas first, then commentary deltas, then progress
updates. Old turns without an event log render as answer-only direct turns.

## Chat routes

- `POST /api/chat/v16`
- `POST /api/chat/v16/actions/:id/confirm`
- `POST /api/chat/v16/input/:id`
- `/chat/new` and `/chat/:id` render v16.
- `/chat/legacy` renders the old client UI.

## Tests

```bash
npm run check
node --import tsx --test server/tests/rocko-v16-*.test.ts
npm run build
```

The live selector e2e runs 50 varied prompts and checks lane, app intent and
selected actions:

```bash
npx --yes tsx scripts/e2e-rocko-v16-selector.ts
npx --yes tsx scripts/e2e-rocko-v16-followup.ts
npm run eval:rocko:v16
```

The follow-up e2e checks context-dependent questions such as “did they
respond” and “what did they say” against the router and selector.

The production eval runs 110 multi-turn decision cases through the real lane
router and tool selector, then scores lanes, missed apps and wrong apps. It
also runs deterministic write/claim safety checks. It is the regression gate
for tool-selection quality; add new real-world failures to its corpus before
changing prompts or discovery.

The v16 suite covers plan validation and fallback, task lifecycle and
completion validation, broker shortlists and risk policy, schema/input
detection, evidence and claim verification, event ordering and reducer
replay, display sanitization, reasoning-effort mapping and pricing, the
kernel’s direct/work/answer flows, fallback, logging compaction, and
cancellation.
