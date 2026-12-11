# Rocko v6: how it works

Status: 2026-11-16  
Scope: the default server-side chat pipeline in `server/lib/rocko/v6`, the shared HTTP/model/search/tool layers it uses, and the live activity trace in `client/src/pages/chat`.

v6 replaces the Claude Agent SDK harness with a small, explicit loop that is easier to see, faster to debug and cheaper to run. The rules are:

- **One step at a time.** d1.1 chooses the task, then the skills, then the first move. The writer does one turn. d1.1 reviews that turn before anything is shown.
- **The plan is visible.** Every stage emits an `activity` event. The UI updates live with labels such as "Gathering evidence", "Drafting the answer", "Reviewing the draft" and "Presenting the answer".
- **The model writes once per turn.** A draft is buffered, reviewed and then delivered in one paced stream. There are no patches, replacements or visible reasoning.
- **Tools are native and bounded.** LFM3-1.7B gets OpenAI-style tool definitions for web search, image search, page reads, skill search and connected MCP tools. Each call is budgeted and deduplicated.
- **Every decision fails open.** If d1.1 misses its deadline, the local plan or the current draft wins. A slow decision never blocks the answer.
- **Research is deterministic first.** When the first move is search, the pipeline starts the search itself and emits real search events immediately. The writer then gets compact numbered notes and can use tools for a follow-up if needed.

## 1. At a glance

```text
Request
  |
  |-- HTTP gate: schema, local safety, identity, rate limits
  v
v6 kernel
  |
  |-- normalize + typo hints
  |-- safety watch (high-stakes only, parallel)
  |-- d1.1 plan: task + primary skill + support skill + first move
  |      deadline 1,100 ms, local fallback
  |-- plan/format/activity events
  |
  |-- first move = search/images/fetch -> deterministic evidence + source notes
  |-- first move = tool ----------------> native MCP/tool loop
  |-- first move = answer ---------------> writer only
  |
  |-- turn 1: LFM3-1.7B draft (streamed into a private buffer)
  |-- d1.1 review: finish / revise / research / answer / clarify
  |      deadline 800 ms, fail-open to finish when a draft exists
  |-- if continue: another turn using the same evidence or one targeted search
  |-- max 3 turns
  |
  |-- sanitize + guard + citation cleanup
  |-- present once with a paced content stream
  v
done
```

## 2. The three decisions

### Plan (d1.1, once)

The planner answers four questions in one decision call:

| Question | Output |
| --- | --- |
| `task` | `answer`, `research`, `create`, `code`, `plan`, `message`, `visual`, `action` |
| `primary_skill` | One of the top local skill candidates |
| `support_skill` | A second useful skill, or `none` |
| `first_move` | `answer`, `search`, `fetch`, `images`, `tool` |

Local ranking supplies the candidate skills, so d1.1 chooses from a short, relevant list instead of all 50 cards. The local route is always available as the fallback plan.

### First turn (LFM3-1.7B)

The turn prompt contains only:

- the core writing contract;
- the selected task, deliverable, format and one or two skill cards;
- compact numbered evidence when research ran;
- the turn directive and tool rules.

There is no 50-card prompt and no separate task or writer agent.

### Review (d1.1, after every draft)

The reviewer sees the request, the draft, the plan and a short evidence preview. It answers three quick questions:

| Question | Output |
| --- | --- |
| `ready` | `true` when the draft is complete, accurate and correctly formatted |
| `next` | `finish`, `revise`, `research`, `answer`, `clarify` |
| `issue` | `none`, `missing_detail`, `too_generic`, `unsupported`, `wrong_format`, `incomplete`, `off_topic` |

The review is capped at 800 ms. If it misses the deadline, a non-empty draft is presented. The verdict becomes the next turn's directive:

- `finish`: present immediately;
- `revise`: one more writer turn with the specific issue;
- `research`: one targeted follow-up search, then another writer turn;
- `answer`: rescue a missing or unusable draft;
- `clarify`: a short unblocking question when no answer is safe.

Visual turns use deterministic validation instead of an extra model review: the JSON is schema-checked, compiled to OpenUI and either accepted or repaired once.

## 3. Evidence and tools

### Deterministic evidence

For `search`, `images` and `fetch` moves, the pipeline:

1. builds one to three short queries from the request, skill and date;
2. starts the search immediately and emits `search_started`;
3. waits up to 3.5 s for results;
4. emits `search_results` with real sources;
5. reads up to two top pages in parallel and emits `tool_started` / `tool_result`;
6. compacts the result into at most 5,000 characters of numbered notes.

That evidence is the only permitted source for current facts, and the writer is told to cite it as `[1]`, `[2]` and so on.

### Native tools for LFM3-1.7B

A turn can expose:

| Tool | Purpose |
| --- | --- |
| `web_search` | Follow-up search when the notes are thin |
| `image_search` | Image requests |
| `fetch_url` | Read a specific page or a supplied URL |
| `search_skills` | Find a more specific playbook |
| `mcp_*` | Connected connector and MCP tools |

Tool calls are bounded by `ROCKO_V6_TOOL_ROUNDS`, `ROCKO_V6_ACTIONS_PER_ROUND`, `ROCKO_V6_SEARCH_BUDGET` and `ROCKO_V6_FETCH_BUDGET`. Duplicate searches and reads are refused, and every tool result is appended to the conversation before the writer continues. If the model rejects the tool schema, the Liquid client retries the turn without tools instead of failing.

MCP servers connect only for action turns, so ordinary chat never pays the connection cost.

## 4. Live UI trace

v6 adds one wire event:

```ts
{
  type: "activity",
  id: string,
  kind: "task" | "skill" | "research" | "draft" | "review" | "present",
  label: string,
  status: "running" | "done" | "error",
  detail?: string,
  turn?: number,
  latencyMs?: number
}
```

The client stores activities as first-class chat parts. While a reply is streaming:

- the agent trace opens automatically;
- the header switches to the current activity label;
- a draft step updates its word count while LFM3-1.7B writes;
- search and page-read events keep their real source cards;
- review and presentation appear as their own rows;
- when the answer starts, the trace stays available but the answer takes focus.

There is no fake token stream from the draft buffer. The user sees honest progress labels and real tool events, then one clean answer.

## 5. Reliability and speed

| Control | Default | Location |
| --- | ---: | --- |
| Plan deadline | 1,100 ms | `v6/budget.ts` |
| Review deadline | 800 ms | `v6/budget.ts` |
| Answer turns | 3 | `v6/budget.ts` |
| Search wait | 3,500 ms | `v6/budget.ts` |
| Search API timeout | 10,000 ms | `v6/budget.ts` |
| Page reads | 2, 1,800 ms each | `v6/budget.ts` |
| Tool rounds | 2 | `v6/budget.ts` |
| Actions per round | 3 | `v6/budget.ts` |
| Writer max tokens | 6,144 | `v6/budget.ts` |
| Direct writer tokens | 2,560 | `v6/budget.ts` |
| History | 12,000 chars | `v6/budget.ts` |
| Route timeout | 90,000 ms | `v6/budget.ts` |

Why it is fast:

- d1.1 makes one short plan call and one short review call.
- The common direct case is one writer call, not a chain of agents.
- Search starts immediately after the plan, with no model tool-choice latency.
- Review decisions run on a compact state, not the full conversation.
- The pipeline never waits for a decision that is not needed.
- A failed plan, failed review or empty turn degrades gracefully instead of retrying the whole loop.
- Citations outside the supplied source range are removed before delivery.
- If an action request has no connector configured, the writer is told not to claim the action happened and to give manual steps instead.

Why it is visible:

- progress labels change at every stage;
- search and tool events are real;
- the draft word count updates while the model writes;
- the review verdict is shown before the answer;
- delivery is paced by paragraphs, not dumped all at once.

## 6. Environment

```bash
ROCKO_PIPELINE=v6
ROCKO_MODEL=lfm3-1.7b
ROCKO_DECISION_MODEL=d1.2-ultra
ROCKO_V6_PLAN_TIMEOUT_MS=1100
ROCKO_V6_REVIEW_TIMEOUT_MS=800
ROCKO_V6_MAX_TURNS=3
ROCKO_V6_MAX_TOKENS=6144
ROCKO_V6_HISTORY_CHARS=12000
ROCKO_V6_THINKING=auto
ROCKO_V6_SEARCH_WAIT_MS=3500
ROCKO_V6_SEARCH_TIMEOUT_MS=10000
ROCKO_V6_PAGE_FETCHES=2
ROCKO_V6_PAGE_FETCH_WAIT_MS=1800
ROCKO_V6_SEARCH_BUDGET=1
ROCKO_V6_FETCH_BUDGET=2
ROCKO_V6_TOOL_ROUNDS=2
ROCKO_V6_ACTIONS_PER_ROUND=3
ROCKO_V6_MCP_WAIT_MS=4000
ROCKO_V6_ROUTE_TIMEOUT_MS=90000
```

The v4 rollback path and the older v3 path remain selectable. `v5` is retired and maps to `v6` with a warning.

## 7. Events

| Event | Purpose |
| --- | --- |
| `plan` | Task, lane, route, deliverable, format, skills, first move |
| `format` | `markdown`, `code` or `visual` |
| `activity` | Live task, skill, research, draft, review and present steps |
| `phase` | Calm progress labels before content |
| `search_*` / `tool_*` | Real retrieval and connector work |
| `notice` | High-stakes or political advisory |
| `content` | The single paced answer stream |
| `done` | Usage, finish reason, pipeline, skills, format, turns and review verdict |
| `error` | Blocked output, timeout or failure |

v6 never emits `reasoning`, `patch`, `replace` or `triage_*`.

## 8. Evaluation

Mocked pipeline eval:

```bash
npm run eval:rocko -- --pipeline=v6
npm run eval:rocko -- --pipeline=all --assert
```

Live end-to-end check (requires a real Liquid key):

```bash
npm run e2e:rocko:v6
```

The v6 tests additionally cover:

- d1.2-ultra plan + review before presentation;
- deterministic search evidence reaching the writer prompt;
- a weak draft being revised and the better draft being presented;
- fail-open behavior when the decision model is unavailable;
- native tool calling with a real search result.

## 9. File map

| Area | File |
| --- | --- |
| v6 orchestration | `server/lib/rocko/v6/kernel.ts` |
| d1.1 task and skill plan | `server/lib/rocko/v6/plan.ts` |
| Deterministic evidence | `server/lib/rocko/v6/search.ts` |
| Writer turns and native tools | `server/lib/rocko/v6/turns.ts` |
| Tool definitions and budgets | `server/lib/rocko/v6/tools.ts` |
| Prompts | `server/lib/rocko/v6/prompts.ts` |
| d1.1 review | `server/lib/rocko/v6/review.ts` |
| v6 budgets | `server/lib/rocko/v6/budget.ts` |
| Shared events | `server/lib/rocko/shared/events.ts` |
| HTTP route | `server/routes/chat.ts` |
| Client stream parser | `client/src/pages/chat/marco-stream.ts` |
| Client data types | `client/src/pages/chat/chat-data.ts` |
| Client chat UI | `client/src/pages/chat/ChatPage.tsx` |
| Tests | `server/tests/rocko-v6.test.ts` |
| Live e2e | `scripts/e2e-rocko-v6.ts` |
