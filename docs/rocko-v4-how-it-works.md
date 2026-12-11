# Rocko v4: how it works

Status: 2026-11-16  
Scope: the default server-side chat pipeline in `server/lib/rocko/v4` plus the shared HTTP, model, search and tool layers it uses.

v4 is a rebuild, not a v3 patch. The rules are:

- **The code makes the plan.** Local routing and skill selection handle the common case with zero decision-model calls.
- **d1.1 is an arbiter, not a chain.** It makes at most one short call, only when the local plan is ambiguous.
- **LFM3-1.7B writes once.** The writer streams the finished answer directly to the user. There is no private draft buffer, verifier pass or hidden revision.
- **Search is speculative and parallel.** Local queries go out together. The kernel reads the top pages, checks whether the evidence is sufficient, and can run one targeted follow-up search. Evidence is compact and cited.
- **Quality is deterministic by default.** Streaming guards, typo repair, deduplication, citation checks and leak checks run without another model call. Deep verification is user-triggered.

v6 is now the default pipeline. Set `ROCKO_PIPELINE=v4` for this fast rollback path. `v3` remains selectable as an older fallback, and `v1` and `v2` are eval-only unless `ROCKO_ALLOW_LEGACY=1`.

## 1. At a glance

```text
Request
  |
  |-- HTTP gate: schema, local safety, identity, rate limits
  v
v4 kernel
  |
  |-- normalize + typo hints
  |-- local route + skill (0 ms, no model)
  |-- optional d1.1 arbiter (ambiguous only, 900 ms cap)
  |-- optional safety watch (high-stakes only, parallel)
  |-- plan event + format event
  |
  |-- direct lane ------------> writer stream ----------> one answer
  |-- research lane ----------> search -> read pages -> optional follow-up -> writer stream
  |-- images lane ------------> one image search -------> writer stream
  |-- action lane ------------> bounded tool loop ------> writer stream
  |-- visual lane ------------> JSON writer + compiler -> one visual
  |
  |-- inline guard: typo repair, scaffolding removal, dedupe, leak checks
  |-- deliver once + done metrics
  v
done
```

The client sees a calm progress label, real search and tool events, and one final answer. It never sees `reasoning`, `patch`, `replace` or agent theatre.

## 2. Lanes

### Direct lane

The default for writing, explaining, coding, planning, editing and ordinary questions.

- No d1.1 call when the local skill match is clear.
- The writer starts immediately.
- The prompt is compact: core behaviour, one skill card, one deliverable contract and the conversation.
- `ROCKO_V4_THINKING=auto` keeps the reasoning pass off for short direct answers and on for research, code and complex documents. Set `1` to force it on or `0` to force it off.

### Ambiguous lane

Used only when the local route has low confidence, for example "help me with this" with no history.

- One d1.1 call answers four questions: search, tools, deliverable and complexity.
- The call is capped at 900 ms. If it misses the deadline, the local plan proceeds.
- A successful call can move the turn to research or action and change the deliverable.

### Research lane

Used for current events, factual lookups, explicit URLs and research skills.

- Local queries are built from the message, the selected skill, keywords and the date.
- All queries go to one search request.
- The kernel waits up to 4,500 ms for evidence, then writes with what it has.
- The top one to three result pages are read in parallel, with a 1.5s cap.
- For medium and high complexity turns, and when research results are thin, d1.1 checks whether the evidence is sufficient and can choose one targeted follow-up query.
- Evidence is compacted to at most 4,000 characters with numbered citations.
- Explicit URLs are fetched directly. Images use one image search and no page reads.

### Images lane

One image search request, then a Markdown answer with the images first.

### Action lane

Used only when the user explicitly asks for a connected tool, connector, MCP server or external action.

- Tool definitions come from `agent-toolkit`.
- Maximum 2 rounds and 3 actions per round.
- Tool results are appended to the conversation, then the writer streams the final answer.

### Visual lane

- The model writes one JSON object.
- Deterministic code validates and compiles it to OpenUI.
- One repair attempt is allowed for invalid JSON.
- If the JSON still fails, the pipeline emits a Markdown table fallback.

## 3. Skills

The 50-card library lives in `server/lib/rocko/v4/skills.ts`. It is data, not an agent.

- Local ranking scores keywords, labels and explicit deliverable intent.
- Explicit requests such as "email", "cover letter", "resume", "Slack" and "DM" win over topic keywords.
- Only the selected card is compiled into the writer prompt.
- There is no skill decision model call and no 50-card prompt.

## 4. Quality controls

- **One delivery.** v4 never emits `patch` or `replace`. The client also ignores those events after content starts.
- **No visible reasoning.** Reasoning deltas are collected only for empty-answer recovery and are never streamed.
- **Typo repair.** Known request and output typos are corrected in the streaming guard.
- **Scaffolding removal.** Raw OpenUI blocks, helper definitions, "Final Answer:" prefixes and meta lines are removed before they reach the client.
- **Duplicate protection.** Repeated paragraphs and repeated shingles are cut in the stream.
- **Leak protection.** Output leaks abort the response with the standard output-safety error.
- **Copyright guard.** Long verbatim quotes are blocked after generation.
- **Safety watch.** High-stakes messages run a parallel d1.1 safety check. The HTTP gate still handles local sensitive-content detection.
- **Improve on demand.** The composer action calls `improveAnswer` from `v4/utility.ts`. It is a user action, not an automatic rewrite.

## 5. Budgets and environment

| Control | Default | Location |
| --- | ---: | --- |
| Arbiter timeout | 900 ms | `v4/budget.ts` |
| Search wait before writing | 4,500 ms | `v4/budget.ts` |
| Page reads | 2 pages, 1,500 ms cap | `v4/research.ts` |
| Search API timeout | 10,000 ms | `v4/budget.ts` |
| Route total timeout | 60,000 ms | `server/routes/chat.ts` |
| Writer max tokens | 6,144 | `v4/budget.ts` |
| Direct writer tokens | 2,048 | `v4/budget.ts` |
| Research writer tokens | 6,144 | `v4/budget.ts` |
| Visual writer tokens | 1,536 | `v4/budget.ts` |
| History | 12,000 / 24,000 chars | `v4/budget.ts` |
| Tool rounds | 2 | `v4/budget.ts` |
| Actions per round | 3 | `v4/actions.ts` |
| MCP connect wait | 4,000 ms | `v4/actions.ts` |

Environment variables:

- `ROCKO_PIPELINE`
- `ROCKO_ALLOW_LEGACY`
- `ROCKO_MODEL`
- `ROCKO_DECISION_MODEL`
- `ROCKO_V4_ARBITER_TIMEOUT_MS`
- `ROCKO_V4_MAX_TOKENS`
- `ROCKO_V4_HISTORY_CHARS`
- `ROCKO_V4_THINKING`
- `ROCKO_V4_SEARCH_WAIT_MS`
- `ROCKO_V4_SEARCH_TIMEOUT_MS`
- `ROCKO_V4_PAGE_FETCHES`
- `ROCKO_V4_TOOL_ROUNDS`
- `ROCKO_ROUTE_TIMEOUT_MS`
- `PARALLEL_API_KEY`
- `PARALLEL_SEARCH_MODE`
- `PARALLEL_SEARCH_MAX_RESULTS`
- `ROCKO_MCP_SERVERS`
- `ROCKO_MCP_ALLOW_PRIVATE`

## 6. Events

| Event | Purpose |
| --- | --- |
| `plan` | Lane, route, format, deliverable, skill, search budget, pipeline `v4` |
| `format` | `markdown`, `code` or `visual` renderer |
| `phase` | Progress label before content starts |
| `search_*` / `tool_*` | Real retrieval and connector work |
| `notice` | High-stakes or political advisory |
| `content` | The single answer stream |
| `done` | Usage, finish reason, pipeline, skill IDs and format |
| `error` | Blocked output, timeout or failure |

v4 never emits `triage_started`, `triage_agent`, `triage_done`, `reasoning`, `patch` or `replace`.

## 7. Evaluation

The mocked pipeline eval runs five fixtures and reports pass rate, tokens, model calls, decision calls and latency:

```bash
npm run eval:rocko -- --pipeline=v4
npm run eval:rocko -- --pipeline=all --assert
```

Current mocked result:

| Pipeline | Fixtures | Total tokens | Model calls | Decision calls |
| --- | ---: | ---: | ---: | ---: |
| v1 | 3 / 5 | 16,257 | 5 | 10 |
| v2 | 5 / 5 | 3,211 | 5 | 5 |
| v3 | 5 / 5 | 10,735 | 5 | 17 |
| v4 | 5 / 5 | 3,307 | 5 | 0 |

The v4 eval also asserts that no fixture emits `reasoning`, `patch`, `replace` or triage events. See `docs/rocko-eval-v4.md`.

The eval is deterministic and mocked. It measures routing, guards, prompt construction, recovery and token overhead, not live model quality.

## 8. Known limits

- The evaluator does not measure live answer quality. Run a real golden set before claiming parity with a frontier model.
- LFM3-1.7B remains the quality ceiling. v4 gives it a clean plan, compact evidence and a focused prompt, but the model itself is the limit.
- Research is limited to the configured search provider and public pages.
- Deep verification is opt-in through the Improve action. It is never part of the default path.
- The streaming guard repairs text before it is emitted. It cannot retract text that was already delivered.
- MCP actions depend on the configured servers and their permissions.

## 9. File map

| Area | File |
| --- | --- |
| v4 orchestration | `server/lib/rocko/v4/kernel.ts` |
| Local routing and arbiter | `server/lib/rocko/v4/router.ts` |
| 50 skill cards and local ranking | `server/lib/rocko/v4/skills.ts` |
| Writer and retry prompts | `server/lib/rocko/v4/prompts.ts` |
| Streaming writer | `server/lib/rocko/v4/writer.ts` |
| Research and evidence compaction | `server/lib/rocko/v4/research.ts` |
| Bounded tool loop | `server/lib/rocko/v4/actions.ts` |
| Streaming guard and sanitizer | `server/lib/rocko/v4/guard.ts` |
| Text normalization and typo repair | `server/lib/rocko/v4/normalize.ts` |
| Visual JSON schema and compiler | `server/lib/rocko/v4/visual.ts` |
| Safety assessment | `server/lib/rocko/v4/safety.ts` |
| Title, routine and Improve utilities | `server/lib/rocko/v4/utility.ts` |
| v4 budgets | `server/lib/rocko/v4/budget.ts` |
| Pipeline registry and legacy gate | `server/lib/rocko/index.ts` |
| HTTP route and SSE | `server/routes/chat.ts` |
| Client stream guard | `client/src/pages/chat/marco-stream.ts` |
| Eval runner | `server/eval/rocko/runner.ts` |
| Eval fixtures | `server/eval/rocko/fixtures.ts` |
