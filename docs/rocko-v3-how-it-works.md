# Rocko v3: how it works

Status: 2026-11-16  
Legacy status: v6 is now the default chat pipeline. Set `ROCKO_PIPELINE=v4` for the fast rollback path, or `ROCKO_PIPELINE=v3` for this older pipeline.  
Scope: the v3 server-side chat pipeline in `server/lib/rocko/v3` plus the shared HTTP, model, search and tool layers it depends on.

v3 replaces the v2 heuristic single-pass pipeline. The design rule is simple:

- **d1.1 makes every agent decision.** Task, skill, research and quality decisions come from the Liquid decision endpoint.
- **LFM3-1.7B does the work.** The writer gets the full decision plan, the selected skill, retrieved evidence, the conversation, its own reasoning pass and the full output budget.
- **The pipeline verifies before it delivers.** A separate verifier checks the draft, and a revision pass fixes real problems.

v1 and v2 are eval-only unless `ROCKO_ALLOW_LEGACY=1` is set. The default is now v4 (`server/lib/rocko/index.ts`).

## 1. At a glance

```text
Request
  |
  |-- route input gate: schema, privacy, local safety, identity, rate limits
  v
v3 pipeline
  |
  |-- safety watch (d1.1, parallel with triage)
  |-- task agent (d1.1)      work, output, effort, structure, research, clarify, premise, thinking
  |-- skill agent (d1.1)     one of 50 skill cards, task-aware candidates
  |-- plan / format events
  |-- research agent         web or image search, page fetch, evidence sufficiency (d1.1)
  |-- writer agent           LFM3-1.7B, full prompt, reasoning, private draft buffer
  |-- verifier agent (d1.1)  complete, grounded, format, revision, more research
  |-- revision pass          LFM3-1.7B rewrites only when the verifier flags a real problem
  |-- recovery               empty answer retry, final failure message
  |-- final guard            leaks, scaffolding, duplicates, typos, copyright
  |-- deliver once           one clean, sanitized answer
  v
done event + metrics
```

The agents run internally. The client sees a calm progress line, the real search and tool events, and one clean final answer. There is no agent theatre, no live reasoning transcript and no mid-answer rewrite.

## 2. Agent chain

### Task agent

`runTaskAgent` in `server/lib/rocko/v3/triage.ts`.

The task agent asks d1.1 eight questions in one request:

- `work`: write, edit, research, analyse, plan, code, decide, explain, other.
- `delivery`: message, document, plan, code, visual, slides, spreadsheet, answer.
- `complexity`: low, medium, high.
- `structure`: direct, sections, steps, timeline, comparison, slides, code, message, table.
- `needs_research`: does the answer need current or externally verifiable information?
- `needs_clarification`: is a critical detail missing?
- `verify_premise`: does the message contain a checkable claim?
- `needs_thinking`: would a deeper reasoning pass materially improve the work?

The local heuristic plan is computed first and is used whenever d1.1 is unavailable, times out or returns an unreadable answer. The task agent then derives the route, format, search depth and writer thinking default.

### Skill agent

`runSkillAgent` in `server/lib/rocko/v3/triage.ts`.

The skill agent chooses one skill from a task-aware shortlist of the 50 cards in `server/lib/rocko/v3/skills.ts`. The shortlist is ranked by message keywords, task category and output compatibility. The decision prompt tells the model not to contradict the task agent's work or output, and to choose `general-answer` only when no specialised skill fits.

### Research agent

`runResearchAgent` in `server/lib/rocko/v3/research.ts`.

The research agent runs only for the `web` and `images` routes.

- An explicit URL is fetched immediately.
- Images use the image search API.
- Normal web turns run one to four queries built from the message, the skill and the task.
- A d1.1 evidence decision then answers: is the evidence sufficient, should the top page be opened, is a second search needed, does the evidence confirm the user's premise, and how reliable are the sources?
- If needed, the agent fetches the top one or two pages and runs one more targeted search.
- Evidence notes include title, URL, publish date, excerpt and fetched page text. They are capped at 14,000 characters and marked as untrusted reference material.

Every search and fetch emits `search_started`, `search_results`, `search_error`, `tool_started` and `tool_result` events, so the UI can show the actual work.

If web search is not configured, the pipeline records `search-not-configured`, tells the writer not to invent current facts, and still produces the best durable answer it can.

### Writer agent

The writer is LFM3-1.7B and receives a decision-built prompt from `server/lib/rocko/v3/prompt.ts`:

- The task plan: work, deliverable, effort, structure, research need.
- The skill instructions.
- A deliverable contract, for example a ready-to-send email, complete runnable code, a slide-by-slide deck, a Markdown spreadsheet or a visual JSON object.
- A structure contract, for example steps, timeline, comparison table or headed sections.
- The evidence contract and the actual source notes.
- The current date and the user's name.
- Typo corrections inferred from the request.
- The full output budget.

The writer generates into a private buffer. Reasoning is kept for recovery, not streamed. The pipeline sanitizes the complete draft before anything is shown, so scaffolding, meta lines, internal leaks, duplicate paragraphs and typos are removed without a visible repair step.

Visual requests use a separate JSON branch: the model writes one visual JSON object, deterministic code compiles and validates the OpenUI source, and the pipeline repairs the JSON once before falling back to a Markdown table.

Explicit MCP, connector or API requests use a bounded action loop before the final answer: the writer can call the connected tools for up to three rounds and four actions per round, then it writes the final answer without tools.

### Verifier agent

`runVerifier` in `server/lib/rocko/v3/verifier.ts`.

After the draft exists, d1.1 reviews it with seven questions: does it deliver the task, is it complete, is it grounded, does it match the requested format, does it need a revision, does it need more research, and how severe are any problems?

The verifier can request a revision, another targeted search, or both. The pipeline then:

1. Runs one focused follow-up search when more evidence is needed.
2. Asks LFM3-1.7B to rewrite the complete answer with the draft, the evidence and the specific issues in context.
3. Replaces the buffered draft with the revised one before delivery.
4. Keeps the original draft if the revision is empty, leaks internal text or fails.

## 3. Reliability and quality controls

- **No model-only routing.** Route, skill, research depth, writing depth and quality checks all come from d1.1 or explicit local guards, never from the writer guessing.
- **Full writer budget.** v3 defaults to 8,192 output tokens and can be raised to 16,384. v2's 4,096 cap is not applied to v3.
- **Deep history.** v3 keeps 24,000 characters of history normally and 40,000 for research, code and visual turns.
- **Reasoning on demand.** The writer uses its reasoning pass for high-effort work, technical and research skills, code and substantive documents. Short emails and direct answers skip it so they feel fast. `ROCKO_V3_THINKING` can force it off or on.
- **Evidence first.** Current facts are retrieved before the writer runs and passed with citations.
- **Verification before delivery.** A separate decision pass checks the final draft and triggers a rewrite only for a real problem. The user never sees the first draft.
- **One clean delivery.** The verified answer is the only content the client receives. No mid-answer `replace`, no answer-reasoning-answer loop and no visible reviser.
- **Hidden reasoning.** The writer's reasoning pass still runs, but it is not streamed as a separate transcript. It is used only as context for the empty-answer retry.
- **Empty-answer recovery.** If the writer returns nothing, the pipeline retries once with a final-answer prompt and the reasoning as context. It never shows raw reasoning as the answer.
- **Output hygiene.** The guard runs on the complete draft before delivery. A final `replace` or `patch` is never needed for normal v3 turns.
- **Safety before content.** The d1.1 safety assessment runs in parallel with triage and is awaited before the answer is generated. A rejection aborts before anything is delivered.
- **Copyright and leak checks.** Long verbatim quotes are blocked, and output leaks abort the response.
- **Tool discipline.** Search, page fetch and MCP budgets are enforced, duplicate calls are not repeated, and over-budget calls return a neutral note rather than an error the small model will apologise for.
- **Structured metrics.** Every agent adds token, cost, decision-call, model-call, tool-call and fallback data to the `done` event and the server log.

## 4. Events

| Event | Purpose |
| --- | --- |
| `phase` | Planning or working label for the progress line |
| `plan` | Route, thinking, visual flag, search budget, deliverable, format, skill IDs, pipeline `v3` |
| `format` | `markdown`, `code` or `visual` renderer |
| `search_*` / `tool_*` | Real retrieval and connector work |
| `notice` | High-stakes or political advisory |
| `content` | The final, sanitized answer |
| `patch`, `replace` | Reserved for rare compatibility repairs; normal v3 turns do not use them |
| `done` | Usage, finish reason, pipeline, skill IDs and final format |
| `error` | Blocked output, timeout or failure |

## 5. Budgets and environment

| Control | Default | Location |
| --- | ---: | --- |
| Task and skill decision timeout | 12,000 ms | `server/lib/rocko/v3/triage.ts:16` |
| Research decision timeout | 12,000 ms | `server/lib/rocko/v3/research.ts:25` |
| Verifier decision timeout | 12,000 ms | `server/lib/rocko/v3/verifier.ts:10` |
| Writer max tokens | 8,192 | `server/lib/rocko/v3/budget.ts` |
| History characters | 24,000 / 40,000 deep | `server/lib/rocko/v3/budget.ts` |
| Research rounds | 2 | `server/lib/rocko/v3/budget.ts` |
| Search budget | 2 to 6 by route and depth | `server/lib/rocko/v3/budget.ts` |
| Action rounds | 3 | `server/lib/rocko/v3/pipeline.ts` |
| Actions per round | 4 | `server/lib/rocko/v3/pipeline.ts` |
| MCP connect wait | 4,000 ms | `server/lib/rocko/v3/pipeline.ts` |
| Route total timeout | 240,000 ms for v3 | `server/routes/chat.ts` |
| First token timeout | 30,000 ms | `server/lib/rocko/shared/model.ts` |
| Stream timeout | 120,000 ms | `server/lib/rocko/shared/model.ts` |

Environment variables:

- `ROCKO_PIPELINE`
- `ROCKO_MODEL`
- `ROCKO_DECISION_MODEL`
- `ROCKO_ROUTE_TIMEOUT_MS`
- `ROCKO_TRIAGE_TIMEOUT_MS`
- `ROCKO_RESEARCH_TIMEOUT_MS`
- `ROCKO_VERIFY_TIMEOUT_MS`
- `ROCKO_V3_MAX_TOKENS`
- `ROCKO_V3_HISTORY_CHARS`
- `ROCKO_V3_THINKING`
- `ROCKO_V3_RESEARCH_ROUNDS`
- `ROCKO_V3_VERIFY`
- `PARALLEL_API_KEY`
- `PARALLEL_SEARCH_MODE`
- `PARALLEL_SEARCH_MAX_RESULTS`
- `ROCKO_MCP_SERVERS`
- `ROCKO_MCP_ALLOW_PRIVATE`

## 6. Evaluation

The mocked pipeline eval runs five fixtures and reports pass rate, tokens, model calls, decision calls and latency:

```bash
npm run eval:rocko -- --pipeline=v3
npm run eval:rocko -- --pipeline=all --assert
```

Current mocked result:

| Pipeline | Fixtures | Total tokens |
| --- | ---: | ---: |
| v1 | 3 / 5 | 16,257 |
| v2 | 5 / 5 | 3,211 |
| v3 | 5 / 5 | 10,735 |

v3 uses more tokens than v2 by design: it runs the extra research, writer, verifier and revision passes that produce the higher-quality answer. See `docs/rocko-eval-v3.md`.

The eval is deterministic and mocked. It measures routing, guards, prompt construction, recovery and token overhead, not live model quality.

## 7. Known limits

- The evaluator does not measure live answer quality. Run a real golden set before claiming parity with a frontier model.
- LFM3-1.7B remains the quality ceiling. The pipeline gives it the best plan, evidence and review loop it can, but a larger model will still win some hard reasoning tasks.
- MCP actions depend on the configured servers and their permissions.
- Research is limited to the configured search provider and public pages.
- The verifier can only detect problems it can judge from the draft and evidence. It is a quality gate, not a proof.
- v3 buffers the answer until generation and verification finish, so the first visible content arrives later than a raw token stream. The tradeoff is a clean answer with no mid-answer rewrite.
- v1 and v2 still duplicate model wrappers and guards. v3 reuses the v2 guard, normalize and visual compiler, but the older pipelines remain separate.

## 8. File map

| Area | File |
| --- | --- |
| v3 orchestration | `server/lib/rocko/v3/pipeline.ts` |
| Task and skill agents | `server/lib/rocko/v3/triage.ts` |
| 50 skill cards and local ranking | `server/lib/rocko/v3/skills.ts` |
| Writer and revision prompts | `server/lib/rocko/v3/prompt.ts` |
| Research agent | `server/lib/rocko/v3/research.ts` |
| Verifier agent | `server/lib/rocko/v3/verifier.ts` |
| v3 budgets and toggles | `server/lib/rocko/v3/budget.ts` |
| Shared model wrappers | `server/lib/rocko/shared/model.ts` |
| Shared intent heuristics | `server/lib/rocko/shared/intent.ts` |
| Output guard and sanitizer | `server/lib/rocko/v2/guard.ts` |
| Text normalization and typo fixes | `server/lib/rocko/v2/normalize.ts` |
| Visual JSON schema and compiler | `server/lib/rocko/v2/visual.ts` |
| Safety assessment and rejection mapping | `server/lib/rocko/v2/safety.ts` |
| Tool runtime | `server/lib/agent-toolkit.ts` |
| Web and image search | `server/lib/web-search.ts` |
| Page fetching | `server/lib/agent-tools.ts` |
| MCP client | `server/lib/mcp/client.ts` |
| HTTP route and SSE | `server/routes/chat.ts` |
| Eval runner | `server/eval/rocko/runner.ts` |
| Eval fixtures | `server/eval/rocko/fixtures.ts` |
