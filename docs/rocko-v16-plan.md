# Rocko v16 — Tasks, Commentary, Final Answer

Status: implemented. See `docs/rocko-v16-how-it-works.md`. Browser/golden
tests are the remaining follow-up.
Owner: Rocko engineering.
Scope: final chat runtime and chat UI. Replaces v15 as the visible chat experience.
Primary model: DeepSeek V4.1 Flash through the Mistral API.
Fallback model: Mistral Medium 3.5.

This document supersedes the earlier v16 draft. The earlier draft described a
collapsed chain-of-thought block with steps. That shape is replaced here by
**tasks**: user-meaningful outcomes that Rocko plans, executes, and closes,
with commentary between them and one final answer at the end.

---

## 0. Executive summary

Rocko v16 is a ground-up, task-based agent runtime, not another prompt/guard
patch on v15.

The visible shape of a turn is:

```
plan
  -> task 1   (steps + reasoning)
  -> commentary
  -> task 2   (steps + reasoning)
  -> commentary
  -> ...
  -> final answer
```

A **task** is something Rocko has to achieve for the user, for example
“Find the event on your calendar”. Inside a task, Rocko takes **steps**
(search connected tools, read events, read a file, run a command) and emits
**reasoning** between those steps. When a task closes, Rocko may speak to the
user in **commentary**. After every task is closed, Rocko writes one
**final answer**. The final answer is a separate, tools-off model call, so it
can never be confused with commentary.

Why this is easier to build than a chain-of-thought UI:

- The task list is explicit, model-planned, and stored. The UI does not infer
  groups from text or tool names.
- Task completion is explicit. The model closes a task; the harness validates
  it. The runtime does not guess when work is done.
- Commentary and the answer are separate phases. There is no
  `answer_reset`, no `promote_commentary`, no demotion heuristic, and no
  text parsing in the client.
- Steps are scoped to a task. Evidence is scoped to a step and aggregated to
  a task, which makes verification and claim checking straightforward.
- The task list doubles as the model’s working plan and as the user’s
  progress view. One structure serves both.

v16 must deliver:

1. A model-driven task loop on DeepSeek V4.1 Flash with native reasoning and
   tool calling.
2. A generic tool broker across built-in tools, user MCP servers, Composio
   apps, skills, projects and attachments.
3. No hardcoded app workflows. No `calendar.ts`, `gmail.ts`, `drive.ts`, etc.
4. A harness-controlled UI event contract. The UI renders events; it does not
   parse text or infer task boundaries.
5. Task blocks with clean steps, collapsed by default, optional raw reasoning.
6. Commentary between tasks, separate from the final answer.
7. Verified actions. A write is only “done” when the result contains
   evidence. Final answers cannot claim unsupported actions.
8. Confirmation for risky writes and an input card for missing required
   fields.
9. A new self-contained framework. v16 must not import v15 or any older
   Rocko engine.

Non-goals:

- No v15 imports.
- No hardcoded app-specific tool definitions.
- No commentary rendered inside the final answer body.
- No final answer rendered inside a task or a commentary block.
- No raw tool names, slugs, MCP/Composio labels or JSON in the UI.
- No “Created/Sent/Updated” claims without evidence.
- No silent model downgrade without an explicit fallback event.
- No `buildMessageFlow`, `answer_reset`, `promote_commentary` or
  `thought for` guessing in the v16 client.

---

## 1. Hard requirements

### 1.1 New folders only

```
server/lib/rocko/v16/
shared/rocko-v16/
client/src/pages/chat/v16/
server/routes/chat-v16.ts
server/tests/rocko-v16-*.test.ts
```

The task runtime lives inside `server/lib/rocko/v16/tasks/`. The capability
broker lives inside `server/lib/rocko/v16/capabilities/`.

### 1.2 No old framework imports

v16 must not import:

- `server/lib/rocko/v15/**`
- `server/lib/rocko/v14_5/**`
- `server/lib/rocko/v14/**`
- `server/lib/rocko/v13/**`
- `server/lib/rocko/v12/**`
- `server/lib/rocko/v11/**`
- `server/lib/rocko/v8_5/**`
- any older Rocko engine

Allowed shared infrastructure:

- `server/lib/liquid.ts`
- `server/lib/web-search.ts`
- `server/lib/sandbox/e2b.ts`
- `server/lib/blob-storage.ts`
- `server/lib/chat-attachments.ts`
- `server/lib/composio/**`
- `server/lib/mcp/client.ts`
- `server/lib/mcp/user-servers.ts`
- `shared/schema.ts`
- `shared/rocko-v16/**`
- `@/components/rocko` design-system kit

### 1.3 Model requirements

- Primary: `deepseek-v4-1-flash-1017`
- Fallback: `mistral-medium-3-5`
- Reasoning effort for DeepSeek: `none`, `low`, `high`, `max`.
- DeepSeek does not accept `medium`; map `medium` to `high`.
- No `mistral-large-4` as primary. It may only be used if the user explicitly
  changes config.
- Pin the model ID. Do not use `latest` aliases in production.

### 1.4 Tool requirements

- One generic tool broker.
- One capability namespace for built-ins, MCP, Composio, skills and projects.
- Dynamic discovery and a per-task relevance shortlist.
- No app-specific branches.
- Schema validation before execution.
- Generic risk, confirmation, input and verification policies.
- Harness control tools for tasks are not capabilities and are never shown in
  the UI.

### 1.5 UI requirements

- `/chat` uses v16.
- `/chat/legacy` keeps the old UI hidden.
- The UI has no `buildMessageFlow`, no commentary heuristics, no task-title
  guessing.
- The UI renders only v16 events.
- A work block contains tasks and commentary in event order.
- The final answer is always separate from the work block.
- Completed work is collapsed by default and expandable.
- Raw reasoning is optional, behind a toggle.

### 1.6 Task invariants

These are hard invariants. Tests must enforce them.

1. A work-lane turn plans 1–8 tasks before any user capability executes.
2. Every user capability call is a step inside exactly one task.
3. Tasks execute sequentially in v1.
4. Every task ends with `done`, `error`, `skipped` or `cancelled` and a
   summary.
5. Reasoning belongs to the task or step that produced it. It never belongs
   to the answer.
6. Work-phase assistant text is commentary. It is never the final answer.
7. The final answer is generated by a separate tools-off model call after all
   tasks are closed. It is always the last block.
8. Direct turns have no task blocks. They contain an optional collapsed
   reasoning row and the answer.
9. A task cannot be marked `done` while it is awaiting confirmation or input,
   and cannot be marked `done` with an unverified write.
10. Display fields never contain raw tool names, slugs, JSON or schema text.
11. Task titles may name an app naturally (“Find it on Google Calendar”) but
    never a raw capability ID or provider slug.
12. No hardcoded app workflows exist in v16.

---

## 2. Terminology

| Term | Definition | UI treatment |
| --- | --- | --- |
| Turn | One user message through one final answer. | One message pair. |
| Task | A user-meaningful outcome Rocko must achieve. Has a title, goal, status, steps, reasoning and evidence. | Task header row inside the work block. |
| Step | One observable action inside a task: a capability call, a web search, a file read, a command, a broker lookup. | Step row under its task. |
| Reasoning | Native model reasoning emitted while planning or working. | Hidden behind “Show reasoning”; segmented per task/step. |
| Commentary | Model prose spoken to the user between or within tasks. Short and work-focused. | Muted prose between task blocks. |
| Final answer | The one answer to the user’s request. | Separate answer block after the work block. |
| Work block | The collapsed container that holds tasks, steps, reasoning and commentary. | Collapsed header when done; expanded while working. |
| Direct turn | A turn that needs no task planning or tools. | Optional “Thought for Ns” row plus the answer. |
| Control tool | A harness-owned task tool (`task_plan`, `task_complete`, `task_add`). Not a capability. | Never displayed. |

The v16 UI does not use the phrase “chain of thought”. It speaks in tasks,
steps and work. “Reasoning” is used only for the optional raw model text.

---

## 3. Model layer

### 3.1 DeepSeek V4.1 Flash facts

| Field | Value |
| --- | --- |
| Mistral API model ID | `deepseek-v4-1-flash-1017` |
| Context window | 1,048,576 tokens |
| Max output | 128k tokens on Mistral’s model page |
| Input modalities | Text and images |
| Output | Text |
| Function calling | Native |
| Structured outputs | Supported |
| Reasoning effort | `none`, `low`, `high`, `max` |
| Unsupported effort | `medium` returns an error |
| Tool choice | `auto`, `none`, `required`, named function |
| Strict function schema | Supported |
| Input price | $0.30 / 1M tokens |
| Cached input | $0.007 / 1M tokens |
| Output price | $1.20 / 1M tokens |
| Status | Third-party model hosted by Mistral, public preview |
| Fallback | `mistral-medium-3-5` |

### 3.2 Env vars

```bash
ROCKO_PIPELINE=v16
ROCKO_V16_MODEL=deepseek-v4-1-flash-1017
ROCKO_V16_FALLBACK_MODEL=mistral-medium-3-5
ROCKO_V16_REASONING=auto
ROCKO_V16_DIRECT_REASONING=none
ROCKO_V16_PLAN_REASONING=low
ROCKO_V16_WORK_REASONING=high
ROCKO_V16_ANSWER_REASONING=low
ROCKO_V16_DEEP_REASONING=max
ROCKO_V16_ROUTE_TIMEOUT_MS=600000
ROCKO_V16_MAX_OUTPUT_TOKENS=16000
ROCKO_V16_DIRECT_MAX_TOKENS=8000
ROCKO_V16_HISTORY_CHARS=24000
ROCKO_V16_TOOL_SHORTLIST=16
ROCKO_V16_TOOL_BUDGET=24
ROCKO_V16_TASK_MAX_TASKS=8
ROCKO_V16_TASK_MAX_STEPS=12
ROCKO_V16_TASK_MAX_ROUNDS=8
ROCKO_V16_TASK_NUDGES=2
ROCKO_V16_COMMENTARY_MAX_CHARS=600
ROCKO_V16_TASK_ADD=1
ROCKO_V16_TEMPERATURE_WORK=0.2
ROCKO_V16_TEMPERATURE_ANSWER=0.6
ROCKO_V16_DEBUG=0
```

Reasoning policy:

- Instant/utility replies: no model call.
- Direct answer call: `none` or `low`.
- Task plan call: `low`.
- Work rounds: `high`.
- Final answer call: `low` by default; `none` for direct turns.
- Deep research: `max` only when explicitly configured or requested.
- If a caller sends `medium`, map to `high`.
- If the fallback model does not support an effort, map to its nearest
  supported value and emit a `notice`.

### 3.3 `server/lib/liquid.ts` changes

- Add `deepseek-v4-1-flash-1017` and `mistral-medium-3-5` to pricing.
- Extend `reasoningEffortFor`:
  - For `deepseek-v4-1-flash`: allow `none`, `low`, `high`, `max`; map
    `medium` to `high`.
  - For `mistral-medium-3-5`: map unsupported values to its supported ladder.
- Keep parsing `reasoning_content`, `reasoning`, and `thinking` deltas.
- Ensure `tool_choice` and `strict` function schemas are passed through.
- Add usage fields for cached input if present.
- Do not send an unavailable effort. Map before the request.

### 3.4 `server/lib/rocko/v16/model.ts`

Responsibilities:

- Wrap `streamChat` / `completeChat` for DeepSeek and the fallback model.
- Yield deltas:
  - `reasoning` → `reasoning.delta`
  - `content` → `commentary.delta` in the work phase; `answer.delta` in the
    answer phase
  - `toolCalls` → broker or task controller
  - `finishReason`, `usage`
- Never merge reasoning into answer text.
- Track model calls, tokens, cached tokens and cost per phase
  (plan/work/answer).
- On model error:
  - If no content or tool call has streamed, retry once.
  - If output has streamed, finalize the current phase with an error event.
  - Fall back to `mistral-medium-3-5` only when the primary model fails
    before content or tool calls.
- Emit a `notice` with code `model.fallback` when fallback is used.
- Expose one request builder that accepts a phase-specific tool list,
  tool-choice, reasoning effort, temperature and max tokens.

### 3.5 Model call sequence

| Phase | Tools exposed | Tool choice | Reasoning | Output event |
| --- | --- | --- | --- | --- |
| Direct answer | none | none | none/low | `answer.*` |
| Task plan | `task_plan` only | forced named function | low | `tasks.planned` |
| Work round | `task_complete`, `task_add`, shortlist | auto | high | `commentary.*`, `step.*`, task events |
| Final answer | none | none | low | `answer.*` |

The final answer call is never allowed to call tools. That is what guarantees
answer separation.

### 3.6 Context policy

- Do not send 1M tokens by default.
- Use `ROCKO_V16_HISTORY_CHARS` and a compact file manifest.
- Send only the selected evidence, the task ledger, and selected historical
  files.
- Keep tool results compact; preserve recent results and summarize older ones.
- Keep tool schemas shortlisted per task, not all tools.
- Do not resend raw reasoning to the model. Reasoning is for the UI only.
- The final answer call receives:
  - the conversation,
  - the task ledger (title, status, summary, evidence),
  - commentary already shown to the user,
  - a compact evidence digest.

---

## 4. Task runtime

This is the core of v16. A task plan replaces the old thinking block, and a
deterministic controller replaces text heuristics.

```
server/lib/rocko/v16/tasks/
  types.ts
  schema.ts       // plan and control-tool schemas, validation
  planner.ts      // forced task_plan round
  controller.ts   // task lifecycle, budgets, completion validation
  commentary.ts   // commentary collection, sanitize, cap
```

### 4.1 Task plan shape

```ts
export interface PlannedTask {
  id: string;
  index: number;
  title: string;      // user-facing, outcome-oriented
  goal: string;       // internal, terse
  doneWhen: string;   // internal acceptance criteria
}
```

`task_plan` schema:

```json
{
  "name": "task_plan",
  "description": "Record the short ordered task list for this turn. Call this once, before doing any work.",
  "strict": true,
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "required": ["tasks"],
    "properties": {
      "tasks": {
        "type": "array",
        "minItems": 1,
        "maxItems": 8,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": ["title", "goal", "done_when"],
          "properties": {
            "title": { "type": "string", "maxLength": 80 },
            "goal": { "type": "string", "maxLength": 400 },
            "done_when": { "type": "string", "maxLength": 400 }
          }
        }
      }
    }
  }
}
```

Task planning rules:

- Titles are outcomes, not tool names: “Find the event on your calendar”, not
  “Call list events”.
- Titles may name an app naturally; they never contain slugs, IDs, JSON or
  provider prefixes.
- 1–8 tasks. Prefer 1–4. A simple request is one task.
- Do not split one action into artificial tasks to look busy.
- Do not include a task that only says “answer the question”. The answer phase
  handles that.
- A task may be “Connect Google Calendar” when a connector is required.
- The harness validates, sanitizes, deduplicates and caps the plan.

### 4.2 Planning round

1. Emit `turn.started` with `lane: "work"`.
2. Emit `phase { phase: "planning" }`.
3. Call the work model with only `task_plan` exposed and a forced named tool
   choice. Reasoning is `low`.
4. Stream any planning reasoning as `reasoning.*` with `phase: "planning"`.
5. On a valid plan, sanitize titles, assign IDs, emit `tasks.planned`, and
   start the first task.
6. On invalid args, return the validation error as a tool result and allow one
   repair attempt.
7. On repeated failure, synthesize one task from the user message:
   title = a short sanitized version of the request, goal = the full request.
   Emit `notice` with code `plan.fallback`.
8. No user capability may execute before `tasks.planned`.

The plan round also gives the model a chance to reason about sequence before
it touches tools. It is one extra model call in the work lane, paid back by
removing the old preflight and planning brief.

### 4.3 Work loop

```ts
while (currentTask || pendingTasks.length > 0) {
  currentTask ??= takeNextPendingTask();
  emit task.started(currentTask);

  while (!currentTask.closed) {
    if (budgetExceeded()) { closeTask(currentTask, "error", "budget"); break; }

    const tools = [taskComplete, taskAdd?, ...broker.shortlist(currentTask)];
    const round = model.stream({
      phase: "work",
      tools,
      toolChoice: "auto",
      reasoningEffort: "high",
    });

    // reasoning deltas -> reasoning.* (task scoped)
    // content deltas   -> commentary.* (never the answer)
    // tool calls       -> capability steps or task controls

    for (const call of round.toolCalls) {
      if (call.name === "task_complete") {
        validateCompletion(currentTask, call.args);
        closeTask(currentTask, args.status, args.summary);
        if (args.handoff) emitCommentary(args.handoff, currentTask.id);
        currentTask = null;
        break;
      }
      if (call.name === "task_add") {
        addTask(call.args);
        continue;
      }
      const step = await broker.execute(call, { taskId: currentTask.id, ... });
      attachStep(currentTask, step);
      attachEvidence(currentTask, step.evidence);
    }

    if (round.toolCalls.length === 0) {
      nudgeOrClose(currentTask);
    }
  }
}
```

### 4.4 Control tools

These are harness tools, not capabilities. They are stripped from the generic
broker namespace and never appear in display events.

| Tool | When | Input | Effect |
| --- | --- | --- | --- |
| `task_plan` | Planning only, forced | `tasks[]` | Emits `tasks.planned`. |
| `task_complete` | Any work round | `status: "done" \| "failed"`, `summary`, optional `handoff` | Validates and closes the current task. Emits `task.completed` and optional commentary. |
| `task_add` | Any work round, when `ROCKO_V16_TASK_ADD=1` | `title`, `goal`, `done_when` | Appends a task, emits `task.added`, max 8 total. |

Rules:

- Control calls must be alone in their round. If `task_complete` arrives with
  other capability calls, reject it with a tool error: “Finish the task in a
  separate step after seeing the results.”
- `task_plan` after planning is rejected.
- `task_add` after the budget is exhausted is rejected.
- Control calls never create steps and never appear in evidence.
- The UI never shows the control tool names.

### 4.5 Task lifecycle

```
pending
  -> running
       -> awaiting_confirmation -> running
       -> awaiting_input        -> running
       -> done | error | skipped | cancelled
```

Completion validation for `status: "done"`:

- The task is not awaiting confirmation or input.
- Every write step in the task has evidence (id, URL, verified success or
  recipient echo). If not, reject completion and return a tool error.
- No write step in the task ended in error without a later successful retry.
- Recipient arguments (emails, attendees) are echoed by the result or by an
  explicit recipient list.
- Read-only tasks do not require evidence.
- A task with no steps may complete as done only if the goal was informational.

`status: "failed"` is always accepted with a summary. A failed task is honest
and can be followed by a recovery task.

When the work loop ends with pending tasks:

- Mark them `skipped` with reason `budget` or `stopped`.
- The final answer must disclose that not everything was completed.
- `turn.completed` reports counts.

### 4.6 Steps

- One capability call becomes one step.
- A broker-internal capability lookup (for example resolving Composio
  schemas) becomes a step only when it actually runs and is visible as work:
  `kind: "search"`, title “Looking through your connected apps”.
- A step has `id`, `taskId`, `kind`, server-generated display, status,
  evidence, timestamps and optional error.
- Multiple tool calls in one round execute sequentially in v1. Each produces
  its own step. Parallel execution is a later optimization.
- Step errors are returned to the model as tool results and marked `error`.
  They are never reported as success.
- The model can retry within the same task. A retry is a new step.

Step titles are server-generated:

- Running: “Searching your connected apps”, “Reading events from your
  calendar”, “Updating the event”.
- Done: “Searched your connected apps”, “Read events from your calendar”,
  “Updated the event”.
- Error: “Couldn’t update the event”.

No raw names, no JSON, no schema text.

### 4.7 Reasoning

- Native reasoning is captured per model round.
- One reasoning segment per round. A segment is scoped to:
  - `phase: "planning"` with no task, or
  - `phase: "task"` with the current task and optional `afterStepId`, or
  - `phase: "answer"` for direct/answer reasoning.
- Reasoning deltas stream as `reasoning.delta`; the final duration is emitted
  on completion.
- Reasoning is never sent back to the model as context.
- Reasoning is sanitized for display: raw capability IDs, provider prefixes,
  JSON blobs and schema fragments are redacted.
- The UI shows reasoning only behind the “Show reasoning” toggle.
- “Thinking between each step” is represented by `afterStepId`: a segment
  created after step 2 renders after step 2.

### 4.8 Commentary

Commentary is Rocko speaking to the user while it works. It is not the answer.

Two sources:

1. **Work-phase content.** Any assistant content streamed during a work round
   is commentary. It is grouped into one block per round, attached to the
   current task or to the gap before the first task.
2. **Task handoff.** `task_complete` accepts an optional `handoff` string.
   When present, the harness emits a commentary block immediately after
   `task.completed`. This guarantees a spoken transition between tasks even
   when the model calls tools silently.

Rules:

- Commentary is 1–2 sentences. No headings, no lists, no code blocks.
- It must not duplicate the final answer.
- It may say what was found, what is next, or what needs approval.
- It never contains raw tool names, slugs, JSON or schema text.
- The harness caps each block at `ROCKO_V16_COMMENTARY_MAX_CHARS` (default
  600) and sanitizes it.
- Commentary is displayed between tasks (or inside the active task after its
  last step). It is never merged into the answer block.
- Comments are optional. A silent task is allowed. The UI never fabricates a
  commentary line.

### 4.9 Final answer phase

The answer phase starts only when every task is closed (done, error, skipped
or cancelled).

1. Emit `phase { phase: "answering" }`.
2. Build the answer context:
   - conversation,
   - task ledger with statuses, summaries and evidence,
   - commentary already shown (for continuity, not repetition),
   - a short limitations line for failed/skipped tasks.
3. Call the model with no tools, no tool choice, and the configured answer
   reasoning.
4. Stream `answer.started`, `answer.delta`, `answer.completed`.
5. Run the claim verifier against the task evidence.
6. Emit `turn.completed` with usage and task counts.

Answer rules:

- The answer is the only place where final prose lives.
- It must not mention internal task/tool mechanics unless the user asked for
  them.
- It must not claim a write succeeded unless the corresponding task has
  evidence.
- If tasks failed or were skipped, say so plainly.
- If the answer is cut off, continue into the same answer block. There is no
  answer reset.

### 4.10 Direct lane

Direct turns skip tasks entirely.

- One tools-off model call.
- Content streams as `answer.*`.
- Native reasoning, if any, streams as `reasoning.*` with `phase: "answer"`
  and no task.
- The UI shows a collapsed “Thought for Ns” row above the answer when
  reasoning exists.
- The claim verifier runs, but a direct turn has no task evidence; action
  claims are stripped or rewritten.

Direct is for chat, explanations, writing and simple questions. Work is for
actions, live facts, attachments, app data, research, multi-step requests and
anything that needs a tool.

### 4.11 Pausing, confirmation and input

- `action.confirmation_required` carries `taskId` and `stepId`.
- `input.required` carries `taskId` and `stepId`.
- The active task enters `awaiting_confirmation` or `awaiting_input`.
- Approve or submit resumes the same task and the same step.
- Reject marks the step `skipped` and returns a tool result to the model; the
  model can choose another path or fail the task.
- On timeout, the step errors, the task errors, and the final answer is
  honest.
- A paused task may not be completed.

### 4.12 Budgets and nudges

- Per task: `ROCKO_V16_TASK_MAX_STEPS`, `ROCKO_V16_TASK_MAX_ROUNDS`.
- Per turn: `ROCKO_V16_TOOL_BUDGET`.
- Plan: one call, one repair attempt.
- If a work round produces no tool calls:
  - If the task has an open write without evidence, nudge once with the
    validation error.
  - If the task is otherwise complete, nudge: “Call task_complete if this task
    is finished; otherwise continue with a tool.”
- After `ROCKO_V16_TASK_NUDGES` failed nudges, close the task as `error` with
  reason `no_progress`, then continue to the next task or the answer.
- Exhausted budgets close remaining tasks as `skipped` and go to the answer.

### 4.13 Canonical trace: calendar event

User: “Add Sam to the event with Maya on Thursday.”

```
turn.started            lane=work, model=deepseek-v4-1-flash-1017
phase                   planning
reasoning.started       phase=planning
reasoning.delta         "I need calendar read, then update, then verify."
reasoning.completed
tasks.planned
  task 1  Find the event on your calendar
  task 2  Add Sam as an attendee
  task 3  Check the update went through
phase                   working
commentary.completed    "I’ll find the event first, then add Sam."
task.started            task 1, running
reasoning.started       task 1
reasoning.delta         "I need the calendar action for listing events."
reasoning.completed
step.started            task 1, search, "Looking through your connected apps"
step.completed          task 1, done, "Found your calendar actions"
reasoning.started       task 1, afterStepId=step1
reasoning.delta         "Thursday is 2026-11-26; list events for that day."
reasoning.completed
step.started            task 1, read, "Reading events from your calendar"
step.completed          task 1, done, evidence=[event id, title, start, attendees]
reasoning.started       task 1, afterStepId=step2
reasoning.delta         "Two events match; the 3pm one is with Maya."
reasoning.completed
step.started            task 1, read, "Extracting the event details"
step.completed          task 1, done, evidence=[event id, time, attendees]
task.completed          task 1, done, summary="Event found", duration
commentary.completed    "Found it — Thursday at 3:00pm with Maya."
task.started            task 2, running
reasoning.started       task 2
step.started            task 2, action, "Adding Sam to the event"
step.completed          task 2, done, evidence=[event id, recipient echo "sam@…"]
task.completed          task 2, done, summary="Attendee added"
commentary.completed    "Sam is on the invite. I’ll verify the attendee list."
task.started            task 3, running
step.started            task 3, read, "Checking the event"
step.completed          task 3, done, evidence=[event id, attendee "sam@…"]
task.completed          task 3, done, summary="Update verified"
phase                   answering
answer.started
answer.delta            "Done — I added Sam to the event with Maya on Thursday at 3:00pm."
answer.completed        verification=verified
turn.completed          tasks: 3 done, 0 failed, 0 skipped
```

Note that “extracting the event details” is a model reasoning segment in the
canonical trace. Extraction over tool results is reasoning, not a fake tool
call. If extraction needs computation over many rows, the model may use the
calculator or a sandbox step instead.

---

## 5. Generic tool broker

This is the capability core. No hardcoded app actions.

### 5.1 Capability model

`server/lib/rocko/v16/capabilities/types.ts`:

```ts
export type CapabilitySource = "builtin" | "mcp" | "composio" | "skill" | "project";

export type CapabilityRisk =
  | "read"
  | "write_local"
  | "write_external"
  | "destructive";

export interface Display {
  title: string;
  titleDone?: string;
  subtitle?: string;
  detail?: string;
  icon?: string;
}

export interface Evidence {
  kind: "id" | "url" | "message" | "thread" | "count" | "success" | "recipient";
  label: string;
  value: string;
}

export interface CapabilityResult {
  ok: boolean;
  summary: string;
  content: string;
  evidence: Evidence[];
  needsInput?: string;
  failure?: boolean;
  raw?: unknown;
}

export interface Capability {
  id: string;
  source: CapabilitySource;
  modelName: string;        // clean alias used with the provider
  display: Display;
  description: string;
  parameters: Record<string, unknown>;
  annotations?: {
    readOnly?: boolean;
    destructive?: boolean;
    openWorld?: boolean;
  };
  risk: CapabilityRisk;
  execute(
    args: Record<string, unknown>,
    ctx: CapabilityContext,
  ): Promise<CapabilityResult>;
  verify?(
    result: CapabilityResult,
    args: Record<string, unknown>,
  ): Evidence[];
}

export interface CapabilityContext {
  userId: string;
  turnId: string;
  taskId: string;
  stepId: string;
  signal: AbortSignal;
  timeZone?: string;
  emit(event: RockoV16Event): void;
  log(line: string): void;
}
```

### 5.2 Sources

`server/lib/rocko/v16/capabilities/sources/`:

- `builtins.ts`
  - `web_search`
  - `read_page`
  - `view_image`
  - `inspect_file`
  - `list_attachments`
  - `run_command`
  - `write_file`
  - `download_file`
  - `use_skill`
  - `list_skills`
- `mcp.ts`
  - Connect to user MCP servers.
  - List tools and schemas.
  - Convert each tool to a capability.
  - Preserve MCP annotations.
- `composio.ts`
  - Connect to the Composio MCP server server-side.
  - Call `COMPOSIO_SEARCH_TOOLS` and `COMPOSIO_GET_TOOL_SCHEMAS` internally.
  - Convert schemas to capabilities.
  - Cache schemas per user/toolkit.
  - Never expose Composio meta-tools to the model.
  - Emit a broker step when a live schema lookup is required.
- `skills.ts`
  - Load user skills from the account store.
  - `use_skill` returns instructions and attachment paths.
  - A skill may declare required capabilities; the broker adds them to the
    current task’s shortlist.
- `projects.ts`
  - Project instructions and files are capabilities/context.
  - Same broker path as skills.

### 5.3 Broker API

`server/lib/rocko/v16/capabilities/broker.ts`:

```ts
class ToolBroker {
  async collect(input: {
    userId: string;
    turnId: string;
    message: string;
    tasks: PlannedTask[];
    skills: UserSkill[];
    mcpServers: UserMcpServerConfig[];
    connectedToolkits: string[];
    signal: AbortSignal;
  }): Promise<Capability[]>;

  shortlist(
    capabilities: Capability[],
    task: PlannedTask,
    message: string,
    max: number,
  ): Capability[];

  specs(capabilities: Capability[]): ToolSpec[];

  async execute(
    capabilityId: string,
    args: Record<string, unknown>,
    ctx: CapabilityContext,
  ): Promise<CapabilityResult>;
}
```

### 5.4 Clean model names

- Capabilities receive a `modelName` alias for the provider.
- Derive it from the display title, lowercased, snake_case, max 64 chars.
- Strip provider prefixes (`mcp_`, `COMPOSIO_`, `GOOGLECALENDAR_`, etc.).
- If two capabilities collide, append a short stable suffix.
- The raw capability id is never sent to the model and never displayed.
- The model sees descriptions with app names, not slugs.
- Tool history across turns is not replayed with raw names.

### 5.5 Per-task relevance shortlist

Rules:

- Always include core built-ins:
  `web_search`, `read_page`, `view_image`, `inspect_file`,
  `list_attachments`, `use_skill`, `list_skills`.
- Always include the task control tools for work rounds.
- Include any capability named in the user message or task title.
- Include capabilities for connected toolkits mentioned in the current task.
- Score remaining capabilities by:
  - exact name/title match,
  - keyword overlap with the task title, goal and user message,
  - schema field overlap,
  - connected app hints,
  - recent use in the same turn.
- Limit to `ROCKO_V16_TOOL_SHORTLIST` (default 16) per task.
- If nothing matches, include the top 8 by score.
- Do not expose all tools every turn.
- Do not expose Composio meta-tools, ever.
- Re-shortlist when a new task starts. This is a benefit of the task model:
  each task gets tools that fit its goal.

### 5.6 Execution pipeline

```
capability selected
  -> JSON Schema validation
  -> required-field check
  -> risk classification
  -> confirmation if risky
  -> execute via adapter
  -> parse result
  -> evidence extraction
  -> postcondition check
  -> step.completed event
  -> task evidence aggregation
```

### 5.7 Schema validation

Use `@cfworker/json-schema` or a small internal validator.

- Validate types, enums, required fields, arrays.
- On invalid args:
  - Emit `step.completed` with `status: "error"`.
  - Return the validation errors to the model as a tool result.
  - Allow one repair attempt.
- On missing required fields:
  - Emit `input.required` with field labels and descriptions, task id and
    step id.
  - Pause the turn.
  - Do not call the provider.
- Field labels come from the schema `title`/`description`; fall back to the
  field name humanized. No app-specific labels.
- Strict schemas are used for harness control tools and controlled built-ins.
  Dynamic MCP/Composio schemas are validated but not forced into strict mode.

### 5.8 Risk policy

`server/lib/rocko/v16/capabilities/policy.ts`:

- If MCP annotations exist:
  - `readOnly: true` → `read`.
  - `destructive: true` → `destructive`.
- Otherwise infer from the capability name and description:
  - read/search/list/get/find/fetch → `read`
  - draft/preview → `write_local`
  - create/add/update/send/post/upload/share/invite → `write_external`
  - delete/remove/cancel/archive → `destructive`
- Confirmation:
  - `read` and `write_local` auto-run.
  - `write_external` and `destructive` require confirmation.
- Config can tighten or relax this, but the default is above.
- Confirmation happens inside the task and pauses only that task.

### 5.9 Generic evidence and verification

`server/lib/rocko/v16/capabilities/evidence.ts`:

- Extract evidence from result objects or text:
  - `id`, `*_id`, `eventId`, `messageId`, `threadId`
  - `url`, `htmlLink`, `webViewLink`, `downloadUrl`
  - `success: true`
  - counts
  - recipient lists
- For write actions:
  - Require at least one evidence item.
  - No evidence → mark `ok: false`, `failure: true`.
- If args contain emails/recipients/attendees:
  - Require the result to echo those recipients or provide a recipient list.
  - Otherwise mark the step unverified.
- No calendar-specific verification. The generic recipient echo covers
  invites.
- Evidence is attached to the step and aggregated on the task.

### 5.10 Claim verifier

`server/lib/rocko/v16/claim-verifier.ts`:

- After the final answer, detect claims:
  - created, sent, updated, deleted, scheduled, invited, uploaded, shared.
- If a claim has no matching task/step evidence:
  - Replace the sentence with an honest statement, or
  - Strip the unsupported claim, or
  - Ask the model for one rewrite without the claim.
- Emit a `notice` if a claim was removed.
- Never allow “invite sent” without recipient evidence.
- A failed or skipped task can never support a success claim.

### 5.11 Display sanitization

`server/lib/rocko/v16/display.ts`:

- Strip:
  - `mcp_`, `COMPOSIO_`, `GOOGLECALENDAR_`, `GOOGLEDRIVE_`, raw slugs.
  - JSON, schema fragments, tool IDs.
  - “tool”, “MCP”, “Composio”, “connected app”, “harness” where they leak
    implementation detail.
- Generate clean titles from capability display metadata.
- Task titles come from the plan; sanitize and cap them.
- Commentary is sanitized with the same rules.
- Reasoning is sanitized for display by redacting raw IDs, JSON and slugs.
- If no display metadata, use a generic title:
  - “Checking your account”
  - “Making the change”
  - “Reading the file”
- Never derive UI titles from raw tool names.

### 5.12 Skills and tools unified

- Skills are capabilities in the same namespace.
- `use_skill` is a built-in capability.
- A skill can declare required capabilities; the broker includes them in the
  current task.
- Skill attachments are written to the workspace and listed in the manifest.
- Project context and routines use the same broker and capability store.

### 5.13 No hardcoded app workflows

Forbidden in v16:

- `calendar.ts`, `gmail.ts`, `drive.ts`, `slides.ts`, `tasks.ts`, `notion.ts`,
  `slack.ts`, `github.ts`.
- App-specific prompt branches.
- App-specific tool names in the model prompt.
- App-specific display labels in the UI.
- App-specific verification functions.

Allowed:

- Generic adapters for built-ins, MCP, Composio, skills and projects.
- Generic policy, schema, evidence, display and task modules.
- A generic Composio resolver that maps any schema to a capability.

---

## 6. Event contract

`shared/rocko-v16/events.ts` is imported by server and client. It supersedes
the v15 wire union for v16 turns.

### 6.1 Types

```ts
export type Lane = "direct" | "work";

export type TurnPhase =
  | "planning"
  | "working"
  | "awaiting_confirmation"
  | "awaiting_input"
  | "answering"
  | "done"
  | "error";

export type TaskStatus =
  | "pending"
  | "running"
  | "done"
  | "error"
  | "skipped"
  | "cancelled"
  | "awaiting_confirmation"
  | "awaiting_input";

export type StepKind =
  | "search"
  | "read"
  | "file"
  | "image"
  | "code"
  | "action"
  | "skill"
  | "artifact";

export type StepStatus =
  | "running"
  | "done"
  | "error"
  | "skipped"
  | "cancelled"
  | "awaiting_confirmation"
  | "awaiting_input";

export type ReasoningPhase = "planning" | "task" | "answer";

export interface TaskDisplay {
  title: string;
  subtitle?: string;
}

export interface StepDisplay {
  title: string;
  titleDone?: string;
  subtitle?: string;
  detail?: string;
  icon?: string;
}

export interface Evidence {
  kind: "id" | "url" | "message" | "thread" | "count" | "success" | "recipient";
  label: string;
  value: string;
}

export interface PlannedTaskWire {
  id: string;
  index: number;
  title: string;
  subtitle?: string;
}

export interface StepWire {
  id: string;
  taskId: string;
  kind: StepKind;
  display: StepDisplay;
  status: StepStatus;
  evidence?: Evidence[];
  error?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface TaskWire extends PlannedTaskWire {
  status: TaskStatus;
  startedAt?: number;
  durationMs?: number;
  steps: StepWire[];
  evidence?: Evidence[];
  error?: string;
}

export interface PendingAction {
  id: string;
  taskId: string;
  stepId: string;
  capabilityId: string;
  display: StepDisplay;
  fields: { label: string; value: string }[];
  risk: "write_external" | "destructive";
  preview?: string;
}

export interface PendingInput {
  id: string;
  taskId: string;
  stepId: string;
  capabilityId: string;
  display: StepDisplay;
  fields: {
    name: string;
    label: string;
    type: "text" | "number" | "email" | "date" | "datetime" | "select";
    required: boolean;
    options?: string[];
  }[];
}

export interface ArtifactWire {
  id: string;
  kind: string;
  title: string;
  provider: string;
  status: string;
  previewUrl?: string;
  editorUrl?: string;
  nativeUrl?: string;
  downloadUrl?: string;
  message?: string;
}

export type RockoV16EventBody =
  | {
      type: "turn.started";
      turnId: string;
      model: string;
      fallbackModel?: string;
      lane: Lane;
      reasoningEffort: "none" | "low" | "high" | "max";
      startedAt: number;
    }
  | { type: "phase"; phase: TurnPhase; label?: string }
  | { type: "tasks.planned"; tasks: PlannedTaskWire[] }
  | { type: "task.added"; task: PlannedTaskWire }
  | { type: "task.started"; task: TaskWire }
  | {
      type: "task.updated";
      id: string;
      display?: TaskDisplay;
      status?: TaskStatus;
      progress?: string;
    }
  | {
      type: "task.completed";
      id: string;
      status: TaskStatus;
      durationMs: number;
      summary?: string;
      evidence?: Evidence[];
      error?: string;
    }
  | { type: "step.started"; step: StepWire }
  | {
      type: "step.updated";
      id: string;
      taskId: string;
      display?: StepDisplay;
      status?: StepStatus;
      progress?: string;
    }
  | {
      type: "step.completed";
      id: string;
      taskId: string;
      status: StepStatus;
      display: StepDisplay;
      evidence?: Evidence[];
      error?: string;
    }
  | {
      type: "reasoning.started";
      id: string;
      phase: ReasoningPhase;
      taskId?: string;
      afterStepId?: string;
      startedAt: number;
    }
  | { type: "reasoning.delta"; id: string; delta: string }
  | {
      type: "reasoning.completed";
      id: string;
      durationMs: number;
    }
  | { type: "commentary.started"; id: string; taskId?: string; startedAt: number }
  | { type: "commentary.delta"; id: string; delta: string }
  | { type: "commentary.completed"; id: string; text: string }
  | { type: "action.confirmation_required"; action: PendingAction }
  | { type: "action.confirmed"; id: string }
  | { type: "action.rejected"; id: string }
  | { type: "input.required"; input: PendingInput }
  | { type: "answer.started" }
  | { type: "answer.delta"; delta: string }
  | {
      type: "answer.completed";
      text: string;
      citations: { title: string; url: string }[];
      verification: "verified" | "partial" | "unverified";
    }
  | { type: "artifact"; taskId?: string; artifact: ArtifactWire }
  | {
      type: "connector.required";
      taskId?: string;
      connector: { toolkit: string; name: string; reason: string; url?: string };
    }
  | { type: "notice"; level: "info" | "warning" | "error"; text: string; code?: string }
  | {
      type: "turn.completed";
      status: "done" | "cancelled" | "error";
      tasks?: { total: number; done: number; failed: number; skipped: number };
      usage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        costUsd: number;
        cachedTokens?: number;
      };
      durationMs: number;
      finishReason?: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
      recoverable: boolean;
    };

export type RockoV16Event = RockoV16EventBody & { seq: number };
```

### 6.2 Rules

- Every display field is server-generated.
- No raw tool names, slugs, JSON or schema text in display, commentary or
  task titles.
- `reasoning.delta` may contain raw reasoning; the server sanitizes it for
  display and the UI hides it behind a toggle.
- Work-phase content is always commentary, never the answer.
- Answer content is always the answer, never commentary.
- `task.completed` is the only source of task done/error status.
- `step.completed` is the only source of step done/error status.
- The UI must not infer status from text.
- Task and commentary blocks are ordered by event sequence.
- On reload, replay the event log through the same reducer.
- Unknown events are ignored.

### 6.3 SSE format

- `Content-Type: text/event-stream`
- `data: <json>\n\n`
- Every event includes `seq`.
- Heartbeat comment every 15 seconds.
- `X-Accel-Buffering: no`.
- Abort on client disconnect.
- Route timeout `ROCKO_V16_ROUTE_TIMEOUT_MS`.
- Persist the event log incrementally (debounced) so a reload can render the
  partial turn and mark it interrupted.

---

## 7. UI

### 7.1 Folder

```
client/src/pages/chat/v16/
  ChatV16Page.tsx
  useTurnStream.ts
  turnMachine.ts
  TurnView.tsx
  WorkBlock.tsx
  TaskBlock.tsx
  StepRow.tsx
  ReasoningRow.tsx
  CommentaryBlock.tsx
  AnswerBlock.tsx
  ConfirmationCard.tsx
  InputCard.tsx
  ArtifactCard.tsx
  NoticeBar.tsx
  UsageFooter.tsx
  store.ts
  types.ts
```

### 7.2 Reducer

`turnMachine.ts` is a pure reducer.

```ts
interface ReasoningView {
  id: string;
  phase: ReasoningPhase;
  taskId?: string;
  afterStepId?: string;
  text: string;
  active: boolean;
  startedAt?: number;
  durationMs?: number;
}

interface TaskView {
  id: string;
  index: number;
  title: string;
  subtitle?: string;
  status: TaskStatus;
  startedAt?: number;
  durationMs?: number;
  steps: StepWire[];
  reasoning: ReasoningView[];
  evidence: Evidence[];
  error?: string;
}

interface CommentaryView {
  id: string;
  taskId?: string;
  text: string;
  streaming: boolean;
  createdAt: number;
}

type WorkItem = { kind: "task"; id: string } | { kind: "commentary"; id: string };

interface TurnView {
  turnId: string;
  phase: TurnPhase;
  model: string;
  fallbackModel?: string;
  lane: Lane;
  plannedTasks: PlannedTaskWire[];
  work: WorkItem[];
  tasks: Record<string, TaskView>;
  commentary: Record<string, CommentaryView>;
  reasoning: Record<string, ReasoningView>;
  answer: {
    text: string;
    streaming: boolean;
    citations: { title: string; url: string }[];
    verification?: "verified" | "partial" | "unverified";
  };
  confirmation?: PendingAction;
  input?: PendingInput;
  artifacts: ArtifactWire[];
  notices: { level: string; text: string; code?: string }[];
  usage?: Usage;
  error?: { code: string; message: string; recoverable: boolean };
}
```

Reducer rules:

- `turn.started` initializes the turn.
- `tasks.planned` stores the plan; it does not create visible blocks.
- `task.added` appends to the plan.
- `task.started` creates a task block and pushes it onto `work`.
- `commentary.started` creates a commentary block and pushes it onto `work`.
- `task.updated` / `task.completed` upsert by task id.
- `step.*` upsert by step id inside the owning task.
- `reasoning.*` upsert by reasoning id; attach to the task when `taskId` is
  present, otherwise keep it at turn level.
- `commentary.delta` appends to the commentary block; `commentary.completed`
  finalizes it.
- `input.required` / `action.confirmation_required` set the pending card.
- `action.confirmed` / `action.rejected` clear the card.
- `answer.delta` appends to answer text only.
- `turn.completed` sets final status, task counts and duration.
- `error` sets the error state.
- Unknown events are ignored.
- Replay is idempotent: a duplicate `task.started` does not create a second
  block.

### 7.3 Turn layout

```
User message

[work block: collapsed when done]
  Worked for 14s · 3 tasks                         v
  when expanded:
    TASK 1  Find the event on your calendar     done  4.2s
      step  Looking through your connected apps   done
      step  Reading events from your calendar     done
      thought for 2s                             (toggle)
      step  Extracting the event details          done
    "Found it — Thursday at 3:00pm with Maya."

    TASK 2  Add Sam as an attendee              done  2.1s
      step  Adding Sam to the event               done
    "Sam is on the invite. I’ll verify."

    TASK 3  Check the update went through        done  1.3s
      step  Checking the event                    done

[final answer, separate]
Done — I added Sam to the event with Maya on Thursday at 3:00pm.
```

The final answer is never inside the work block, even when the work block is
expanded.

### 7.4 Work block header

Collapsed header uses the existing trace-header grammar: a 36px text row,
15px medium, `--rocko-mid-soft`, a chevron, hover fill and focus ring.

Labels:

- Planning: `Planning the work`
- Active: `Working on task 2 of 3 · Add Sam as an attendee`
- Active with one task: `Working on it · Find the event on your calendar`
- Done: `Worked for 14s · 3 tasks`
- One done task: `Worked for 4s · 1 task`
- Mixed outcome: `Worked for 14s · 2 tasks · 1 failed`
- Cancelled: `Stopped after 3 tasks`
- Direct reasoning: `Thought for 3s`
- Fallback: append `· fallback`

Do not use “Thought for …” for a work turn that contains tasks. Use “Worked
for …”.

### 7.5 Task block

- A task header row, not a heavy card.
- Left: status dot; task title at 13px `--rocko-ink-soft`; optional 9.5px
  uppercase index label (`TASK 1`).
- Right: meta `3 steps · 4.2s`, status label, chevron.
- Expanded: a left hairline rail (`--rocko-line`) with step rows.
- Active task expands by default.
- Completed tasks collapse after completion; the user’s manual toggles win.
- Failed task header shows the error tone and a two-line error detail.
- Skipped/cancelled tasks are muted.
- Use `AnimatePresence` and `MotionItem` for task/step add/remove.

### 7.6 Step row

- 16px icon from a small local icon map by `StepKind`.
- 13px running/done title, 12px `--rocko-muted` subtitle.
- Right status: animated dot while running, check when done, danger icon on
  error.
- Evidence renders as compact chips or a secondary line. No raw IDs unless
  the user asks for details; show a short id/URL label.
- Hover reveal: “Open” for URLs, “Copy” for IDs.
- No raw tool names.

### 7.7 Reasoning row

- Between steps: `Thought for 2s` in 11px `--rocko-faint`, with a chevron.
- Expanded: raw sanitized reasoning in 11.5px mono, max height 260px, the
  existing `marco-reasoning-scroll` treatment.
- Task-level and global “Show reasoning” toggles. Default off.
- Direct turns: one `Thought for Ns` row above the answer.
- Reasoning is never rendered in the answer.

### 7.8 Commentary block

- Plain prose, 13.5px `--rocko-mid-soft`, max-width readable, no bubble, no
  card, no heading.
- Sits between task blocks.
- If commentary arrives while a task is running, render it inside that task
  after the last step, or in the gap if it arrives after `task.completed`.
- Markdown is allowed but limited to inline emphasis and links. No headings,
  no lists, no code fences.
- Hover reveals nothing; commentary is not actionable.

### 7.9 Answer block

- Markdown, full ink.
- Live caret while streaming.
- Citations.
- Copy and retry.
- No process text, no task labels, no commentary.
- Verification badge (subtle) when partial/unverified.

### 7.10 Confirmation card

- Title: what will happen.
- Fields: exact values (title, date/time/timezone, attendees, recipients,
  subject).
- Risk label.
- Approve / Cancel.
- No execution before approve.
- Uses the task/step display; no raw names.

### 7.11 Input card

- One card for missing required fields.
- Labels and types from the schema.
- Submit resumes the task.
- No model call until the user submits.
- Cancel marks the step skipped and lets the model recover.

### 7.12 Design system

- Use `@/components/rocko` kit and tokens.
- No hardcoded hex, radii or shadows.
- `ease-spring` / `ROCKO_EASE` for motion.
- Hairline borders, ambient shadows, monochrome ink, green accent only for
  send/selection/status dots.
- The work block matches the existing trace-header style, not a new visual
  language.
- New UI tokens, if needed, go into `customizationCssVars()` and the `:root`
  fallback.

### 7.13 Routing

- `/chat/new` → v16.
- `/chat/:id` → v16.
- `/chat/legacy` → old ChatPage.
- `/chat/projects`, `/chat/routines`, `/chat/connectors`, `/account` can keep
  the existing shell until migrated.
- Old chats render as answer-only v16 turns.

### 7.14 Persistence

- Store the event log per turn alongside the assistant message.
- The current chat blob (`rocko_chats.data`) can carry
  `events: RockoV16Event[]` and `pipeline: "v16"`; no new table is required
  for v1.
- Replay through the reducer on reload.
- Do not store derived-only state without the event log.
- Cap a stored event log (for example 2 MB per turn); keep task summaries and
  evidence if reasoning must be trimmed.
- Keep chat sync compatible. Old turns without events render as a single
  answer block.
- A reload during an active turn renders the partial log and marks it
  interrupted; the user can retry.

---

## 8. Server route and registry

### 8.1 Endpoints

- `POST /api/chat/v16`
- `POST /api/chat/v16/actions/:id/confirm`
- `POST /api/chat/v16/input/:id`

### 8.2 Confirmation/input store

- In-memory map keyed by `turnId:actionId` or `turnId:inputId`.
- Stores the pending resolver, user id, task id, step id, capability id,
  args, expiry.
- TTL 5 minutes.
- On approve:
  - Emit `action.confirmed`.
  - Execute the capability.
  - Continue the same task and the same SSE stream.
- On reject:
  - Emit `action.rejected`.
  - Mark the step skipped.
  - Let the model recover or fail the task.
- On input submit:
  - Merge values into args.
  - Validate again.
  - Continue the same task.
- On timeout:
  - Emit `error` with `recoverable: true`.
  - Close the task as error.
  - Emit a final answer that is honest about the pause.

### 8.3 Pipeline registry

- Add `"v16"` to `PipelineId`.
- `selectedPipelineId()` defaults to `v16`.
- `getChatPipeline("v16")` loads `v16/kernel`.
- v15 remains server-selectable only as a rollback.
- v16 imports nothing from v15.

### 8.4 Request inputs

Same as current chat:

- messages with per-message attachment metadata
- attachments for the current turn
- connectors
- MCP servers
- skill capabilities
- research mode
- timezone
- userName

### 8.5 Security

- Rate limits.
- Auth.
- Sensitive-content checks.
- Attachment URL validation.
- SSRF guards for remote files/images.
- No secret logging.
- No raw provider payloads in UI events.
- Task/commentary/reasoning display passes through the sanitizer.
- Persisted event logs contain no secrets or raw provider envelopes.

---

## 9. Tests and evals

### 9.1 Unit

- `server/tests/rocko-v16-tasks.test.ts`
  - plan validation, dedupe, cap
  - planning fallback
  - task add
  - sequential execution
  - completion validation
  - failed/skipped tasks
  - budgets and nudges
  - commentary handoff
  - answer only after all tasks close
- `server/tests/rocko-v16-broker.test.ts`
  - capability collection
  - per-task relevance shortlist
  - clean model aliases
  - schema validation
  - risk classification
  - input-required detection
- `server/tests/rocko-v16-evidence.test.ts`
  - evidence extraction
  - write postconditions
  - recipient echo
  - claim verifier
- `server/tests/rocko-v16-events.test.ts`
  - event shape
  - task/step/reasoning/commentary ordering
  - no raw names/slugs/JSON in display, titles, commentary or reasoning
  - phase ordering
- `server/tests/rocko-v16-reducer.test.ts`
  - task streaming
  - commentary interleaving
  - reasoning segmentation
  - confirmation
  - input
  - done/error
  - replay idempotence
- `server/tests/rocko-v16-model.test.ts`
  - DeepSeek reasoning parsing
  - effort mapping (no `medium`)
  - fallback to Medium 3.5
  - phase-specific tool exposure
- `server/tests/rocko-v16-files.test.ts`
  - workspace manifest
  - view_image
  - inspect_file
  - historical file selection

### 9.2 Integration

- Mock DeepSeek SSE + MCP/Composio.
- Tool-use matrix:
  - Calendar read/write as two tasks
  - Gmail read/send
  - Notion read/write
  - Slack read/send
  - GitHub read/write
  - file/image inspection
  - skill with attachment
- Assert:
  - the model sees only shortlisted clean tools
  - no `COMPOSIO_*` or `mcp_` in the model tool list
  - every capability call belongs to a task
  - task completion pauses execution
  - missing fields produce an input card
  - failed write produces an error task and an honest answer
  - successful write produces evidence and a verified claim
  - commentary appears only between/within tasks, never in the answer
  - the answer call has tools disabled
  - no unsupported claim in the final answer
  - no raw names in any display field

### 9.3 Browser/golden

Add `@playwright/test` or an equivalent browser test setup.

- Collapsed `Working on it` → `Worked for Xs · N tasks`.
- Expand the work block.
- Expand a task.
- Show reasoning toggle.
- Commentary between tasks.
- Task error state.
- Confirmation card approve/cancel.
- Input card submit.
- Live answer streaming, separate from the work block.
- Reload from the event log.
- No raw tool names visible.
- Direct turn shows an answer with no task block.

### 9.4 Live e2e

- Calendar create with missing date → input card.
- Calendar create with attendee → confirmation → verified success.
- Gmail send → confirmation.
- Notion/Slack/GitHub through the generic broker.
- Skill with attachment.
- Image inspection.
- A multi-task request where commentary is visible between tasks.

### 9.5 Commands

```bash
npm run check
node --import tsx --test server/tests/rocko-v16-*.test.ts
npm run build
```

---

## 10. Migration and rollout

### 10.1 Phases

1. Scaffold v16 folders, event contract, config, model client, task types and
   schemas.
2. Build the task planner and controller: plan, tasks, steps, reasoning,
   commentary, completion validation, budgets.
3. Build the generic broker and adapters.
4. Build the kernel: direct lane, work lane, answer phase, confirmation,
   input, claim verifier.
5. Build the v16 UI and reducer.
6. Replace `/chat` with v16; keep `/chat/legacy`.
7. Add tests and golden traces.
8. Update docs, env, render config.
9. Rebuild `dist`.
10. Validate live calendar, email, Notion/Slack/GitHub, files and skills.

### 10.2 Config

- `ROCKO_PIPELINE=v16`
- `ROCKO_V16_MODEL=deepseek-v4-1-flash-1017`
- `ROCKO_V16_FALLBACK_MODEL=mistral-medium-3-5`
- `ROCKO_V16_REASONING=auto`
- `ROCKO_V16_TOOL_SHORTLIST=16`
- `ROCKO_V16_TASK_MAX_TASKS=8`
- `ROCKO_V16_ROUTE_TIMEOUT_MS=600000`

Update:

- `.env.example`
- `render.yaml`
- `docs/environment-variables.md`
- `docs/rocko-v16-how-it-works.md`
- `AGENTS.md` if v16-specific commands are needed.

### 10.3 Old chats

- Render old messages as answer-only v16 turns.
- Do not synthesize tasks from old commentary or tool traces.
- Do not show raw old tool names.
- Keep old chats readable and copyable.

---

## 11. Acceptance criteria

- DeepSeek V4.1 Flash is the primary model.
- Mistral Medium 3.5 is the fallback.
- No `medium` reasoning effort is sent to DeepSeek.
- The model sees a clean per-task shortlist, not all tools.
- No `COMPOSIO_*` or `mcp_` tools are exposed to the model.
- No hardcoded app workflows exist in v16.
- Tool use works across built-ins, MCP, Composio, skills and projects.
- Work-lane turns plan tasks before executing capabilities.
- Every capability call is a step inside a task.
- Tasks execute sequentially and close with a status and summary.
- Reasoning is segmented per task/step and hidden by default.
- Commentary appears between tasks and is never the final answer.
- The final answer is a separate tools-off call and is always last.
- Direct turns have no task block.
- Risky writes require confirmation.
- Missing required fields produce an input card.
- Failed writes cannot be reported as success.
- “Created/Sent/Updated” claims require task evidence.
- The UI shows task blocks, a separate live answer, and no raw internal
  strings.
- `/chat` is v16; `/chat/legacy` is hidden.
- v16 has no v15 or older Rocko imports.
- Typecheck, v16 tests, browser/golden tests and the build pass.

---

## 12. Risks and open decisions

### Risks

- DeepSeek V4.1 Flash is a public-preview third-party model. Pin the ID and
  monitor availability.
- Task planning adds one model call per work turn. Keep the plan short and
  use low reasoning.
- The model may over-plan. Cap tasks, prefer one task for simple work, and
  measure with evals.
- The model may complete a task too early. Write-completion validation catches
  unverified writes; read completeness is an eval problem, not a runtime
  heuristic.
- The model may under-use `task_complete`. Strong prompt rules, structured
  tool errors and a small nudge budget keep it on track.
- Commentary can become noisy or duplicate the answer. Cap it, sanitize it,
  and keep it out of the answer prompt except as continuity.
- Dynamic Composio schema discovery adds latency. Cache aggressively and emit
  a broker step only when a live lookup runs.
- Per-task shortlists can miss a tool. Include user-named apps and connected
  toolkits; measure misses in evals.
- Generic verification may be too strict for tools that do not return ids.
  Keep a clear “unverified” path, never a fake success.
- Confirmation UX adds friction. Keep it fast and specific.
- 1M context is expensive. Cap context and send relevant evidence only.
- DeepSeek reasoning tokens count toward output cost. Use `high` for work,
  `low` for plan/answer, `none`/`low` for direct.
- Persisted event logs grow with reasoning. Cap size and trim reasoning first.

### Open decisions

- Task control tool names: `task_plan`, `task_complete`, `task_add` are the
  default. They are never visible in the UI.
- Task count: max 8, default guidance 1–4.
- Confirmation policy: risky writes only. Tune verbs after evals.
- Evidence strictness: require id/link for writes; allow explicit success only
  when no id exists, but mark it `partial`.
- Commentary at every boundary: recommended via `handoff`, not required.
- Collapsed defaults: all completed work collapsed; active task expanded.
- Plan visibility: show task count in the header; show pending tasks only when
  the work block is expanded.
- Parallel tasks: not in v1.
- Browser test framework: Playwright preferred.
- v15 server rollback: keep env-selectable, never visible in the UI.
- Old chat migration: answer-only v16 rendering.

---

## 13. Implementation checklist for the build agent

1. Create `shared/rocko-v16/events.ts` with the full task/commentary/answer
   contract.
2. Create `server/lib/rocko/v16/config.ts`.
3. Create `server/lib/rocko/v16/model.ts` with phase-aware requests and
   fallback.
4. Update `server/lib/liquid.ts` for DeepSeek pricing, effort mapping, strict
   tools and cached tokens.
5. Create `server/lib/rocko/v16/tasks/types.ts`.
6. Create `server/lib/rocko/v16/tasks/schema.ts` with `task_plan`,
   `task_complete`, `task_add` and validation.
7. Create `server/lib/rocko/v16/tasks/planner.ts`.
8. Create `server/lib/rocko/v16/tasks/controller.ts`.
9. Create `server/lib/rocko/v16/tasks/commentary.ts`.
10. Create `server/lib/rocko/v16/capabilities/types.ts`.
11. Create `schema.ts`, `policy.ts`, `evidence.ts`, `display.ts` under
    `capabilities/`.
12. Create source adapters: `builtins.ts`, `mcp.ts`, `composio.ts`,
    `skills.ts`, `projects.ts`.
13. Create `broker.ts` with clean aliases and per-task shortlists.
14. Create `claim-verifier.ts`.
15. Create `v16/kernel.ts` with direct, plan, work and answer phases.
16. Create `server/routes/chat-v16.ts`.
17. Register v16 in `server/lib/rocko/index.ts`; default v16.
18. Create `client/src/pages/chat/v16/turnMachine.ts`.
19. Create `useTurnStream.ts`.
20. Create `WorkBlock`, `TaskBlock`, `StepRow`, `ReasoningRow`,
    `CommentaryBlock`, `AnswerBlock` and the cards.
21. Replace `/chat` routes with v16; add `/chat/legacy`.
22. Add persistence of the event log and replay.
23. Add unit and integration tests.
24. Add browser/golden tests.
25. Update env, render config and docs.
26. Run typecheck, tests and build.
27. Verify no v15 imports:
    `rg -n "v15|v14_5|v14/|v13/|v12/|v11/|v8_5" server/lib/rocko/v16 client/src/pages/chat/v16`
28. Verify no raw names in UI events:
    `rg -n "mcp_|COMPOSIO_|GOOGLECALENDAR_|GOOGLEDRIVE_" server/lib/rocko/v16 client/src/pages/chat/v16`
29. Verify no hardcoded app modules exist in v16.
30. Verify no text heuristics in the v16 client:
    `rg -n "buildMessageFlow|answer_reset|promote_commentary" client/src/pages/chat/v16`
31. Rebuild `dist` and confirm the new UI and v16 strings are present.

---

## 14. Definition of done

v16 is done only when:

- The visible chat is the new task-based framework and UI.
- DeepSeek V4.1 Flash is driving real turns.
- Work turns show tasks, steps and reasoning as separate things.
- Commentary appears between tasks and is clearly not the answer.
- The final answer is separate, last, and verified.
- Tool use works generically across multiple apps and skills.
- Risky writes are confirmed.
- Missing inputs are requested.
- Failed actions are honest.
- No raw internal strings reach the UI.
- The full v16 test suite and build pass.
