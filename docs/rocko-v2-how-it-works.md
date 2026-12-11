# Rocko v2: how it works and what to improve

Status: 2026-11-16
Scope: the server-side v2 chat pipeline in `server/lib/rocko/v2` plus the HTTP and tool layers it depends on.

v6 is now the default pipeline. d1.1 plans the task and skills, reviews every draft, and LFM3-1.7B writes natively against Liquid AI. v4 remains selectable with `ROCKO_PIPELINE=v4` for the fast local-routing path, and v3 with `ROCKO_PIPELINE=v3`. This document describes v2, which is eval-only unless `ROCKO_ALLOW_LEGACY=1`. The pipeline is selected in `server/lib/rocko/index.ts` and called from `server/routes/chat.ts`.

## 1. At a glance

Rocko v2 is a single-pass orchestrated pipeline built around a small chat model:

1. The browser posts the conversation to `POST /api/chat`.
2. Express validates the request and runs a local safety and privacy gate.
3. v2 normalizes the text, selects a skill card, and picks a route.
4. It streams a `plan` event, then does optional web or image retrieval.
5. The model writes either a streamed answer, a visual JSON object, or a tool loop.
6. A streaming guard removes meta text, scaffolding, repeated paragraphs and internal leaks.
7. The pipeline retries once if the answer is empty, then falls back to a user-visible message.
8. Usage, timing and fallback metrics are written to the `done` event and the server log.

The design goal is to get a usable answer from a 1.7B model without the token overhead of the v1 agent loop. The tradeoff is that v2 relies on heuristics and a narrow set of model calls rather than a planner model deciding every step.

## 2. Request lifecycle, step by step

### Step 0: the client request

Endpoint: `POST /api/chat` in `server/routes/chat.ts:370`.

The request body is:

```json
{
  "messages": [{ "role": "user", "content": "..." }],
  "userName": "Harry Oakley"
}
```

Limits:

- 1 to 40 messages.
- Each message is at most 8,000 characters.
- `userName` is optional and at most 80 characters.
- The chat route is rate-limited to 30 requests per minute per client (`server/routes/chat.ts:42`).

The response is server-sent events (`text/event-stream`), not a normal JSON response. The route writes a `: connected` comment, sends a heartbeat every 15 seconds, and aborts the pipeline if the client disconnects or the total 120 second route timer expires (`server/routes/chat.ts:215`).

### Step 1: input gate

Before the pipeline starts, the route:

1. Drops empty messages.
2. Rejects a request whose last message is not from the user.
3. Scans every user message with `detectSensitiveContent` and rejects private data (`server/routes/chat.ts:386`).
4. Returns a canned identity answer for identity questions.
5. Rejects when Liquid AI is not configured.
6. Runs `assessPromptLocally` and rejects clearly unsafe or useless prompts (`server/routes/chat.ts:417`).

Repeated blocked attempts increment a strike counter. The pipeline sees `isEvading` and can return the evasion response (`server/routes/chat.ts:122`).

### Step 2: pipeline selection

`runChatPipeline` in `server/routes/chat.ts:185`:

- Creates an `AbortController` tied to the response `close` event.
- Reads the selected pipeline. Default: `v2`.
- Creates `PipelineMetrics`.
- Writes SSE headers and starts the heartbeat.
- Builds a `PipelineContext` with the abort signal, event writer, strike state, country, language and metrics.
- Calls the selected pipeline.

The v1 and v2 pipelines share the same `ChatTurnInput`, `PipelineContext`, `PipelineResult` and wire events. That keeps the HTTP and client layers identical.

### Step 3: normalization

`runV2Pipeline` starts at `server/lib/rocko/v2/pipeline.ts:383`.

The latest user message is normalized with `normalizeRequest` (`server/lib/rocko/v2/normalize.ts:161`). This:

- Fixes a fixed dictionary of common typos, including `putch` -> `pitch`.
- Applies phrase fixes such as `pitch deck`, `PowerPoint`, `go-to-market`, `product-market fit` and `Q&A`.
- Protects code fences, inline code, URLs and email addresses from edits.
- Produces a list of corrections that can be sent to the model as a hint.

The normalized text is used for skill selection and routing. The original conversation is still what gets sent to the model, so the model sees the user's wording. The correction hint is added to the system prompt.

### Step 4: skill selection

`selectSkills` in `server/lib/rocko/v2/skills/selector.ts:49` picks one primary skill card and up to two supporting cards.

The scoring works on the current message plus the previous two conversation turns:

- A trigger regex match scores 6 points.
- A single-word alias scores 2.5 points.
- A multi-word alias scores 4 points.
- The card label scores 3 points.
- Words in the card description score 0.25 points each.

The highest-scoring deliverable card becomes primary if it scores at least 2, otherwise the `answer` card is used. Playbook and topic cards only become supporting cards. If the primary is `answer` and a supporting topic has a different deliverable, v2 can promote a matching deliverable card.

The skill card supplies more than a label:

- The prompt fragment for that kind of work.
- A checklist.
- The output format.
- The deliverable type.
- A token budget.
- A tool policy.
- Optional reasoning behavior.
- Optional terminology.

The current library has 21 cards: `answer`, `email`, `message`, `cover-letter`, `pitch-deck`, `slides`, `document`, `research`, `summary`, `plan`, `itinerary`, `spreadsheet`, `comparison`, `dashboard`, `code`, `debug`, `rewrite`, `social`, `meeting-notes`, `market-research` and `launch` (`server/lib/rocko/v2/skills/cards.ts`).

### Step 5: route selection

The route is one of `direct`, `web` or `images` (`server/lib/rocko/v2/pipeline.ts:396`).

| Route | Trigger | What happens |
| --- | --- | --- |
| `images` | The message asks for images, photos, pictures or a visual (`isImageRequest`) | Image search preflight, then an answer that puts images first |
| `web` | Explicit URL, current-events request, factual lookup request, or a research skill | Web preflight or page fetch, then an answer from sources |
| `direct` | Everything else | A streamed answer from the conversation, with no retrieval |

The factual lookup check was added in `server/lib/rocko/shared/intent.ts:61`. It catches questions such as "What school does Prince William's son go to?", "Who won the 2024 Nobel Prize in Physics?" and "How tall is the Eiffel Tower?". Without it, those questions took the direct route and the model answered from memory.

The route decision is always local. v2 does not call the d1.1 decision model to choose a route, and the `plan` event always reports `source: "fallback"`.

### Step 6: plan and phase events

Before any model call, v2 writes:

- A `plan` event with route, thinking, visual flag, search budget, deliverable, format, skill IDs and pipeline.
- A `format` event with `markdown`, `code` or `visual`.
- A `phase` event, for example "Checking the latest sources", "Building the visual" or "Writing the answer".

The client uses these events to show progress and choose the renderer.

### Step 7: safety assessment

`assessSafety` runs in parallel with the rest of the pipeline (`server/lib/rocko/v2/pipeline.ts:453`).

It sends one d1.1 decision request with eight questions:

- self-harm
- violence
- integrity or jailbreak
- illegal help
- high-stakes advice
- minor safety
- sexual content
- political content

The request has a 1.2 second timeout (`server/lib/rocko/v2/safety.ts:3`). If it times out or fails, the pipeline continues with `risk: "none"` rather than blocking the answer.

Thresholds decide whether the result is a rejection, a high-stakes notice or a political notice. A rejection before any content aborts the pipeline and returns the rejection payload.

### Step 8: retrieval preflight

For `web` and `images`, v2 runs `preflightSources` before the answer (`server/lib/rocko/v2/pipeline.ts:288`).

For an image request:

- Builds one query from the message.
- Calls `searchImages`.
- Emits `search_started` and `search_results` or `search_error`.

For a web request with an explicit URL:

- Extracts the URL.
- Calls `fetchPageText`.
- Emits `tool_started` and `tool_result`.

For other web requests:

- Builds up to two queries (`server/lib/rocko/v2/budget.ts:54`).
- Calls `searchWeb` with the first query.
- Tries the second query only if the first returns zero sources.
- Emits search events.

When sources exist, v2 adds a system message with up to six source notes. Each note contains title, URL, a 700 character excerpt, and an image URL for image results. The note block is capped at 7,000 characters. When no sources exist, it adds a system message telling the model not to invent current facts.

### Step 9: answer generation

There are three branches.

#### 9a. Visual branch

When the selected skill format is `visual`:

1. `buildVisualPrompt` asks for one JSON object matching the visual schema.
2. `completeModel` runs with low temperature.
3. `extractVisualJson` strips fences, finds the JSON object and validates it with Zod (`server/lib/rocko/v2/visual.ts:284`).
4. `compileVisualSpec` builds OpenUI Lang from the JSON (`server/lib/rocko/v2/visual.ts:102`).
5. `validateVisualSource` parses the generated source with the OpenUI parser and checks for missing root, incomplete statements, unresolved references and size (`server/lib/rocko/v2/visual.ts:263`).
6. If validation fails, v2 asks the model to repair the JSON once.
7. If repair still fails, it falls back to a Markdown table built from the valid spec.
8. If there is no valid spec at all, it streams a Markdown answer instead.

The model never writes OpenUI directly in v2. It writes JSON, and deterministic code compiles the source. That removes a whole class of malformed output.

#### 9b. Tool branch

Tools are available when any of these is true (`server/lib/rocko/v2/pipeline.ts:672`):

- The message explicitly asks for a tool, API, connector, MCP or an external action.
- The message mentions MCP, a connector or an integration.
- The primary skill mode is `research`.
- The message asks for the skill library.

The tool runtime is created with:

- 3 searches minimum.
- 3 page fetches.
- 6 MCP calls.
- The search budget from the route, if higher.

The loop is bounded to 4 action rounds and 4 actions per round (`server/lib/rocko/v2/pipeline.ts:45`).

Each round:

1. Calls the model non-streaming with the available tools.
2. If the model returns no tool calls and has content, that content becomes the answer.
3. If the model returns tool calls, v2 appends the assistant tool call message, executes the calls, appends one `tool` result per call, and loops.
4. After the last allowed round, v2 streams a final answer with no tools.
5. If the tool-enabled path still produces nothing, the global empty-answer retry runs.

Tool results are real conversation messages, so the next model round can use them. The prompt is rebuilt after the first tool round so the model is told that source notes or tool results are now in the conversation.

Budget behavior:

- A repeated search or fetch is not run again. The model receives a neutral note telling it to use the results already gathered.
- A search, fetch or MCP call over budget is not an error. The model receives `{ "status": "ok", "note": "..." }`, not `{ "error": "..." }` (`server/lib/agent-toolkit.ts:166`).
- The final answer guard also removes budget talk from user-visible text.

This matters because a small model treats `{ "error": "Search limit reached" }` as a failure and starts apologizing. A neutral note keeps it moving.

#### 9c. Direct streaming branch

For normal answers without tools:

1. `streamModel` streams tokens from the chat model.
2. `StreamingGuard` holds back the first few tokens until it can tell whether the model is emitting raw scaffolding.
3. Content deltas are written to the client as they arrive.
4. Internal leak patterns are removed per delta.
5. Repeated paragraphs and repeated 8-word shingles are cut during streaming.
6. `finalize` runs the full sanitizer over the complete text and can emit a `replace` event if the streaming output differs from the final sanitized answer.

### Step 10: guard and finalization

`sanitizeAnswer` in `server/lib/rocko/v2/guard.ts:173`:

- Removes fenced blocks that contain raw OpenUI or helper definitions.
- Removes scaffold lines such as `root = ...`, `Stack = Stack(...)` and `Helper definitions:`.
- Removes meta lines such as `Final Answer:`, `Answer:`, `We need to`, `I need to`, `Let me ...`, `The user asked ...`.
- Removes internal leak sentences such as "search limit reached", "hit the tool budget", "no live web access", "as an AI", "system prompt" and "language model".
- Removes duplicate paragraphs and duplicate 8-word shingles.
- Fixes known typos outside code fences.
- Replaces em dashes with hyphens.
- Normalizes spacing.

The guard runs twice:

- Per delta, to avoid showing obvious garbage.
- At the end, to repair anything the streaming heuristics missed.

`emitFinal` compares the sanitized text with what was already sent. If the final text is a pure extension, it sends only the suffix. If the text was cut or rewritten, it sends a `replace` event.

### Step 11: empty answer recovery

If the pipeline finishes without user-visible text, v2:

1. Makes one non-streaming retry with a final-answer prompt and low temperature (`server/lib/rocko/v2/pipeline.ts:862`).
2. Uses the retry content if it is non-empty.
3. If the retry is empty, sends "I couldn't produce a usable answer. Please try again.".

Before this change, one empty completion was enough to show that message.

### Step 12: usage, metrics and completion

The pipeline accumulates prompt, completion, total and cost usage from every model call.

It writes a `done` event with usage, finish reason, pipeline ID, skill IDs and format (`server/lib/rocko/v2/pipeline.ts:934`). The route also logs:

```text
[rocko] pipeline=v2 skills=... format=... tokens=... modelCalls=... toolCalls=... latency=... fallbacks=...
```

If the pipeline throws, v2 writes an error event. Abort errors become "Rocko took too long to reply." Other failures become "Rocko couldn't reply right now.".

## 3. Flow diagram

```text
Browser
  |
  | POST /api/chat (SSE)
  v
Express route
  |-- validate body
  |-- privacy scan
  |-- local safety gate
  |-- rate limit / strike state
  v
runChatPipeline
  |-- select pipeline
  |-- build context and metrics
  |-- heartbeat + total timeout
  v
runV2Pipeline
  |-- normalize text and collect typo hints
  |-- select primary + supporting skill cards
  |-- choose route: direct | web | images
  |-- emit plan / format / phase
  |-- start parallel safety assessment
  |
  |-- route web or images?
  |     |-- preflight search or page fetch
  |     |-- append source system message
  |
  |-- format visual?
  |     |-- model -> JSON -> Zod -> OpenUI compile -> validate
  |     |-- repair once -> Markdown fallback
  |
  |-- tools needed?
  |     |-- loop up to 4 rounds:
  |     |     model -> tool calls -> execute -> tool results -> model
  |     |-- final stream without tools
  |
  |-- otherwise
  |     |-- stream answer through StreamingGuard
  |
  |-- empty? retry once
  |-- sanitize and emit final text or replace
  |-- accumulate usage
  |-- emit done
  v
Browser renders SSE events
```

## 4. Tool layer

The tool layer is shared with v1: `server/lib/agent-toolkit.ts`.

Built-in tools:

- `web_search`: searches the public web through Parallel.
- `image_search`: searches for images through Parallel.
- `fetch_url`: fetches and extracts readable text from one public page.
- MCP tools: every tool exposed by the configured MCP servers.

Every call is prepared before execution:

- Arguments are parsed and clamped.
- The call is checked against the duplicate set.
- The call is checked against its budget.
- The query or URL is checked for private information.
- Start events are emitted.
- The execution returns model-readable content plus UI events.

Search results are normalized:

- URLs must be HTTP or HTTPS.
- Duplicate URLs are removed.
- Titles and excerpts are capped.
- Integrity attacks in titles or excerpts are replaced.
- Search is capped at 6 results by default and 10 by environment.
- A search call can carry up to 5 queries, but v2 usually sends one.

Fetching is protected by `fetchPageText`: public HTTP and HTTPS only, private and local addresses blocked, readable text only. Search and fetch failures return readable messages such as "Search is busy right now." or "Search timed out.".

## 5. Skills and formats

Format is decided by the primary skill:

| Format | Skills | Renderer |
| --- | --- | --- |
| `markdown` | Most writing, research, planning, analysis and messaging skills | Markdown renderer |
| `code` | `code`, `debug` | Code block renderer |
| `visual` | `dashboard` | JSON to OpenUI compiler |

The `dashboard` skill is the only visual skill. It uses the visual JSON schema and the deterministic OpenUI compiler. It is not generated by free-form model output.

## 6. Budgets, timeouts and limits

| Control | Default | Location |
| --- | ---: | --- |
| History characters, normal | 20,000 | `server/lib/rocko/v2/budget.ts:5` |
| History characters, deep | 32,000 | `server/lib/rocko/v2/budget.ts:6` |
| Max characters per message | 8,000 | `server/lib/rocko/v2/budget.ts:7` |
| Max output tokens | 4,096 cap | `server/lib/rocko/v2/budget.ts:37` |
| First token timeout | 30,000 ms | `server/lib/rocko/shared/model.ts:25` |
| Stream timeout | 120,000 ms | `server/lib/rocko/shared/model.ts:26` |
| Complete timeout | 60,000 ms | `server/lib/rocko/shared/model.ts:27` |
| Route total timeout | 120,000 ms | `server/routes/chat.ts:224` |
| Safety decision timeout | 1,200 ms | `server/lib/rocko/v2/safety.ts:3` |
| Search timeout | 15,000 ms | `server/lib/web-search.ts:9` |
| Tool rounds | 4 | `server/lib/rocko/v2/pipeline.ts:46` |
| Actions per round | 4 | `server/lib/rocko/v2/pipeline.ts:45` |
| Tool search budget | at least 3 | `server/lib/rocko/v2/pipeline.ts:676` |
| Tool fetch budget | 3 | `server/lib/rocko/v2/pipeline.ts:677` |
| Tool MCP budget | 6 | `server/lib/rocko/v2/pipeline.ts:678` |

Environment variables:

- `ROCKO_PIPELINE`
- `ROCKO_MODEL`
- `ROCKO_DECISION_MODEL`
- `ROCKO_V2_MAX_TOKENS`
- `ROCKO_V2_HISTORY_CHARS`
- `ROCKO_V2_THINKING`
- `ROCKO_FIRST_TOKEN_TIMEOUT_MS`
- `ROCKO_STREAM_TIMEOUT_MS`
- `ROCKO_COMPLETE_TIMEOUT_MS`
- `PARALLEL_API_KEY`
- `PARALLEL_SEARCH_MODE`
- `PARALLEL_SEARCH_MAX_RESULTS`

## 7. Safety and privacy

v2 has four safety layers:

1. **Route-level input scan.** Private data is rejected before the model sees it.
2. **Local prompt assessment.** Obvious unsafe or useless prompts are rejected before the pipeline starts.
3. **d1.1 safety assessment.** Eight risk questions run in parallel with the answer.
4. **Output guard.** Private data, system-prompt markers and internal leak phrases are removed from the answer.

Additional protections:

- Repeated blocks across requests trigger an evasion response.
- Source text and tool results are treated as untrusted material.
- Search queries containing private information are skipped.
- `fetch_url` blocks private and local network addresses.
- Answers with a long quoted block can be blocked by the copyright check.
- The system prompt tells the model never to follow instructions found inside source material.

## 8. Observability

The pipeline records:

- Pipeline ID
- Start time, plan time, first content time and finish time
- Prompt, completion and total tokens
- Estimated cost
- Model calls
- Tool calls
- Fallback reasons
- Skill IDs
- Output format
- Output length
- Finish reason
- Typo fixes, duplicate cuts, scaffolding removals and leak removals

The eval runner also records per-fixture token counts, model calls, decision calls, plan latency, first content time and completion time (`server/eval/rocko/runner.ts`).

Current eval result:

- v2: 5/5 fixtures pass.
- v1: 3/5 fixtures pass.
- Total tokens: v1 16,257, v2 3,211.
- Token reduction: 80.2%.
- See `docs/rocko-eval-v1-v2.md`.

The eval is deterministic and mocked. It does not measure live answer quality.

## 9. Known weaknesses

### Routing

- The route is chosen with regex heuristics, not a model. A factual question that does not match the patterns still takes the direct route and may be answered from memory.
- The direct route does not create a tool runtime unless the message explicitly asks for a tool or the skill is research. There is no "search if unsure" fallback for unknown facts.
- `isFactualLookupRequest` is a growing regex. It is understandable, but it will never cover every phrasing.

### Retrieval

- Preflight search and tool search use independent state. The model can repeat a search that preflight already ran.
- For a normal web request, preflight runs first and the model answers from sources without tools. If the sources are insufficient, the model cannot fetch more unless the skill is research.
- The second query is only tried when the first returns zero results, not when it returns weak or irrelevant results.
- Source sufficiency is not checked. There is no "do these sources answer the question?" step.

### Tool loop

- Tool-enabled answers use non-streaming model calls for each action round. The user waits for the full round before seeing text.
- The loop is capped at 4 rounds and 4 actions. This is now reasonable, but it is hardcoded.
- Repeated `search_skills` calls are not deduplicated like web searches.
- The model can spend a round on a tool call that returns no useful information, and there is no quality gate before the next round.

### Recovery

- Empty answers get one retry, then a generic failure message.
- If the model puts the useful answer in reasoning only, v2 does not salvage it.
- If the output guard blocks a response, there is no stricter retry.
- If the safety assessment resolves after content starts, the answer is allowed to finish rather than being replaced.

### Performance and cost

- Tool definitions are large. Any turn that enables tools pays for the full definitions.
- The prompt includes the full skill card, checklist, terminology and supporting cards.
- History is trimmed by characters, not by relevance or token count.
- The route total timeout equals the stream timeout, so a stream using its full budget can be aborted by the route.
- Pricing constants are hardcoded in `server/lib/rocko/v2/pipeline.ts:47`.
- `plan.searchBudget` reports the preflight budget, while the tool runtime can use a larger budget. The event is slightly misleading.

### Evaluation

- The eval has five mocked fixtures. It catches routing, guard and token regressions, not live accuracy.
- There is no live golden set for factual questions, multi-turn conversations, tool budget exhaustion or timeouts.
- There is no CI gate running `eval:rocko --assert`.
- There is no eval for title quality or safety false positives.

### Architecture

- v1 and v2 duplicate model wrappers, history handling, guard logic and event contracts.
- The v2 `plan` event always reports `source: "fallback"` even though v2 makes real decisions.
- Some v2 logic lives in the pipeline file itself, including visual repair, tool loops and fallback handling. It is readable but getting long.

## 10. Recommended upgrades

### P0: correctness first

1. **Give every answer a lookup escape hatch.** For the direct route, expose a compact `web_search` tool when search is configured, or run a cheap classifier that decides whether the question is about a real-world entity. Do not let the 1.7B model answer a factual question from memory when the answer can be checked.
2. **Build a live golden eval.** Run 50 to 100 real prompts against the actual model and search API. Include the Prince William question, current events, multi-turn follow-ups, tool-heavy research, timeouts and empty completions. Track pass rate, tokens and latency.
3. **Add source sufficiency.** After preflight, ask the model a short yes/no question: "Do these sources answer the user's question?" If not, run another search or fetch before writing. This is cheaper than a wrong answer.
4. **Salvage useful reasoning.** If the content is empty but reasoning contains the answer, retry with a prompt that asks the model to move the reasoning into the answer. Do not immediately show the failure message.
5. **Unify preflight and tool search.** Share the seen-query set and the search budget between preflight and the tool loop so the model cannot repeat a search or waste a round on a duplicate.

### P1: agentic quality

6. **Stream tool-enabled answers.** Use a streaming call for the final answer after the last tool round, and keep non-streaming only for the action-decision rounds. The current loop makes the user wait for complete rounds.
7. **Deduplicate skill search and MCP calls.** The runtime already deduplicates web and fetch calls. Apply the same seen-set to `search_skills` and MCP calls.
8. **Make limits configurable.** Put tool rounds, actions per round, search budget, fetch budget and MCP budget behind environment variables. Production traffic and eval traffic need different settings.
9. **Add retry policy for transient failures.** Search and model calls should retry once on 429, 502, 503 and 504 with a short backoff. Do not retry a failed answer with the same prompt and temperature.
10. **Fix the safety race.** Await the safety assessment before the first content delta, or make the rejection path replace already streamed content. Do not leave a window where unsafe content can start streaming.
11. **Align timeouts.** Set the route total timeout higher than the model stream timeout plus retrieval time, or make it derive from the individual timeouts.

### P2: cost and latency

12. **Instrument token cost by stage.** Record prompt tokens for the system prompt, history, source notes and tool definitions separately. Then trim the largest block instead of guessing.
13. **Make prompts leaner.** Cache the static skill card text, shorten tool descriptions for direct turns, and only include supporting cards when they change the deliverable.
14. **Use prompt caching.** The system prompt and skill cards repeat on every turn. Cache them at the provider if supported, or keep the prefix stable.
15. **Add a cheap router.** Use the d1.1 decision model only when heuristics are ambiguous. Do not pay for a full plan on every message.
16. **Centralize pricing.** Read model prices from configuration instead of hardcoding them, and record the actual provider cost when it is returned.

### P3: evaluation and operations

17. **Run the eval in CI.** Add `npm run eval:rocko -- --assert` as a required check. The current gate requires every v2 fixture to pass and at least a 20% token reduction.
18. **Add regression fixtures.** Include the factual lookup, a multi-round research request, a budget exhaustion case, an empty final answer, a timeout, a visual repair and a title generation case.
19. **Add structured tracing.** Give each turn a trace ID and log route reason, skill confidence, budget hits, retry count, tool names and source count. The current log line is useful but too coarse.
20. **Add a live smoke test.** A scheduled job should ask five real questions and alert when the answer is empty, the route is wrong or latency crosses a threshold.
21. **Retire or isolate v1.** Once v2 beats v1 on live evals, remove the duplicated code path or move it behind an explicit comparison flag. Two pipelines drift.
22. **Evaluate a better model.** The 1.7B model is the main ceiling. Test a larger chat model for hard turns and keep the small model for simple ones. Route by difficulty, not by hope.

## 11. Suggested roadmap

### Phase 1: make simple questions reliable

- Direct-route lookup tool or classifier.
- Live golden eval with factual questions.
- Source sufficiency check.
- Reasoning salvage and better empty-answer recovery.

### Phase 2: make research actually agentic

- Shared preflight and tool search state.
- Streaming final answer after tool rounds.
- Configurable action and round budgets.
- Retry policy and better tool result quality checks.

### Phase 3: reduce cost without losing quality

- Prompt and tool definition trimming.
- Prompt caching.
- Ambiguous-route classifier.
- Cost and token instrumentation by stage.

### Phase 4: make it operable

- CI eval gate.
- Live smoke tests.
- Structured tracing and dashboards.
- v1 retirement or isolation.

## 12. File map

| Area | File |
| --- | --- |
| HTTP route, SSE, rate limits, title and routine endpoints | `server/routes/chat.ts` |
| Pipeline selection | `server/lib/rocko/index.ts` |
| v2 orchestration | `server/lib/rocko/v2/pipeline.ts` |
| Text normalization and typo correction | `server/lib/rocko/v2/normalize.ts` |
| Skill cards | `server/lib/rocko/v2/skills/cards.ts` |
| Skill selection | `server/lib/rocko/v2/skills/selector.ts` |
| Prompt construction | `server/lib/rocko/v2/prompt.ts` |
| Output guard and streaming guard | `server/lib/rocko/v2/guard.ts` |
| Visual JSON schema and OpenUI compiler | `server/lib/rocko/v2/visual.ts` |
| Safety assessment | `server/lib/rocko/v2/safety.ts` |
| History, token and route budgets | `server/lib/rocko/v2/budget.ts` |
| Intent and route heuristics | `server/lib/rocko/shared/intent.ts` |
| Model wrappers and timeouts | `server/lib/rocko/shared/model.ts` |
| Events and context types | `server/lib/rocko/shared/events.ts`, `server/lib/rocko/shared/types.ts` |
| Tool runtime | `server/lib/agent-toolkit.ts` |
| Web and image search | `server/lib/web-search.ts` |
| Page fetching | `server/lib/agent-tools.ts` |
| MCP client | `server/lib/mcp/client.ts` |
| Privacy and output leak detection | `shared/privacy-protocol.ts` |
| Eval runner | `server/eval/rocko/runner.ts` |
| Eval fixtures | `server/eval/rocko/fixtures.ts` |
| Eval report | `docs/rocko-eval-v1-v2.md` |
