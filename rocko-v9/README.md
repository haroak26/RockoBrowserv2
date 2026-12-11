# Rocko v9.5 — Simple Agentic Harness

A deliberately minimal agent loop you can build on. Three model tiers, three tools, 25 skills, one consistent answer format.

```
prompt box ──▶ usefulness gate ──▶ turn loop ───────────────────▶ final answer
   (user)      (d1.2: useful?     │ d1.2 picks one action:        (Mistral Small 4,
               direct? agentic?)  │ search / fetch / calc /         fixed template,
                                    │ read_skill / finish            temp 0)
                                    │
                                    ├─ every turn, d1.2 shows calibrated CoT:
                                    │   "considering next action: search 70% ..."
                                    │   "selecting skills, reading skills as
                                    │    options: researching-web 81% ..."
                                    ├─ LFM3 1.7B fills the search query
                                    ├─ after each action the harness emits
                                    │   one past-tense commentary line
                                    └─ next turn reviews the new observations
```

## The pipeline

1. **Prompt box** — CLI (`rocko.py`) or `--prompt`. User sends a prompt.
2. **Usefulness gate** — `d1.2` answers two typed questions: is this actionable (noul), and direct vs agentic (choice). Not actionable → one-line clarify; direct → straight to the answer model.
3. **Turn loop** — one `d1.2` decision per turn, `ROCKO_MAX_TURNS` default 8. Every request asks up to three typed questions at once: the next `action` (choice over 5 options), the best `skill` (choice over the not-yet-loaded catalog — so skill deliberation happens every turn), and the `fetch_url` (text read from the transcript, when URLs are present). Zero generated tokens, no JSON to parse — the choice answer includes a full calibrated probability distribution, which the harness prints as live CoT.
4. **Commentary** — after each action the harness emits one short past-tense line ("I searched the web for ... and found 5 sources.", "I read nodejs.org."). It is deterministic and instant, so the visible cadence is thought/tool group → commentary → next thought/tool group → final answer, like Claude's interleaved turns.
5. **Search fill** — d1.2 decides *that* a search is needed; a short question that needs no context becomes its own query, otherwise **LFM3 1.7B** writes the query from task + recent observations. The small model only does constrained fill jobs (query, calc expression, transcript compaction) — too narrow to get wrong. Validators + short timeouts + deterministic fallbacks mean a weak small-model output can never stall the loop.
6. **Review** — next turn, d1.2 sees the new observations and continues, varies, or calls `finish`.
7. **Finish** — the full transcript goes to **Mistral Small 4** (`mistral-small-2603`), which writes the final answer through the pinned house template (auto-loaded from `skills/formatting-answers`). The writer runs in streaming mode and every token is forwarded through the kernel as it arrives, so the user sees the answer grow instead of waiting for the whole completion. The answer leads with the direct answer and never contains a Sources/References section, source titles or raw URLs; claims cite the transcript's numbered results inline as `[1]`, and the product renders the actual source list from the search trace. A cleaner strips a stray source section and wrapper heading; if it changed the streamed draft, the kernel sends one final `replace`.

## Model roles (defaults, zero env overrides needed)

| Role | Model | Endpoint | Key picked up from |
|---|---|---|---|
| Decisions + gate | `d1.2` (Liquid) | `api.liquid.ai/decisions/v1/systemone` | `LIQUID_API_KEY` |
| Fill | `lfm3-1.7b` (Liquid) | `api.liquid.ai/openai/v1` | `LIQUID_API_KEY` |
| Answer writer | `mistral-small-2603` | `api.mistral.ai/v1` | `MISTRAL_API_KEY` |
| Web search | Parallel Search | `api.parallel.ai/v1/search` | `PARALLEL_API_KEY` |

All override-able (`ROCKO_DECISION_BASE_URL/_MODEL/_API_KEY`, `ROCKO_FILL_*`, `ROCKO_ANSWER_*`); every provider is plain HTTP, stdlib-only Python.

## Search providers

Tried in order until one returns results: **Parallel Search** (if `PARALLEL_API_KEY`) → Brave (`ROCKO_BRAVE_API_KEY`) → Tavily (`ROCKO_TAVILY_API_KEY`) → DuckDuckGo lite → DuckDuckGo html. The DDG scrapers need no key but rate-limit under bursts, which is why an API provider is preferred. The objective sent to Parallel is the user task, so its excerpts are focused on the actual goal.

## Skills (Claude Agent Skills format)

Each skill is `skills/<name>/SKILL.md` — YAML frontmatter (`name`, `description` with third-person triggers, per the [Agent Skills spec](https://agentskills.io/specification)) plus markdown instructions. Progressive disclosure keeps context cheap: only name + description sit in every d1.2 request (as choice criteria); the body is loaded only on a `read_skill` action, never twice, and loaded skills are removed from future criteria.

25 skills ship with v9: researching-web, citing-sources, fact-checking, exploring-codebases, editing-code, debugging-code, testing-code, managing-git, reviewing-code, writing-shell-commands, scripting-python, crafting-regex, handling-json, writing-sql, analyzing-data, integrating-apis, reviewing-security, editing-prose, summarizing-text, building-comparisons, calculating-math, converting-units, planning-tasks, explaining-concepts, formatting-answers.

Add a skill: `mkdir skills/my-skill && write SKILL.md` (name must match the folder). It is validated at startup and picked up on the next run.

## Tools

`web_search` (multi-provider), `fetch_url`, `calculator`. Tool failures become `TOOL ERROR` observations instead of crashing the run. Three consecutive no-progress turns (NOTEs or tool errors) stop the loop early and answer with what was gathered.

## Reliability

- Decision layer is parse-free (typed answers, zero generated tokens); every other call is validated, retried, then falls back deterministically.
- Empty completions (LFM3 hybrid-thinking truncation) are detected and retried with a generous token budget.
- Temperature 0 for answers; the answer template is pinned and enforced; transcript grounding is instructed.
- The answer writer streams tokens live over the JSON line protocol (`content_delta`); the kernel forwards them as `content` events and sends a single final `replace` only when cleanup changed the text.
- Context budget (`ROCKO_TRANSCRIPT_BUDGET`) triggers LFM3 compaction; observations are truncated per-tool; duplicate queries are blocked.
- Every run writes a JSONL trace to `runs/` (decisions with probabilities, fills, tool results with previews, timings, token usage).

## Cost accounting

Every run tracks what it spent and prints it after the answer:

```
cost to produce: $0.00220 (decision $0.00015, fill $0.00071, answer $0.00035, search $0.00100, 9033 in / 3693 out tokens)
```

- `decision` (d1.2): uses the `cost` field the Liquid decisions API returns per call; falls back to `input_tokens * $0.02/M`.
- `fill` (lfm3-1.7b): API cost field if present, else computed at $0.08/M in + $0.20/M out.
- `answer` (mistral-small-2603): computed at $0.15/M in + $0.60/M out.
- `search`: $0.001 per Parallel request (keyless DDG scrapers are free).
- All prices are env-overridable (`ROCKO_DECISION_PRICE_IN`, `ROCKO_FILL_PRICE_IN/_OUT`, `ROCKO_ANSWER_PRICE_IN/_OUT`, `ROCKO_SEARCH_PRICE`); the per-run total also lands in the `run_end` trace event.

## Run

```bash
python3 rocko-v9/rocko.py --smoke     # offline wiring test, mocked models+tools, no keys needed
python3 rocko-v9/rocko.py --skills    # list the catalog
python3 rocko-v9/rocko.py              # prompt box (uses LIQUID_API_KEY / MISTRAL_API_KEY / PARALLEL_API_KEY if set)
python3 rocko-v9/rocko.py --prompt "what changed in the mistral small lineup this year?"
```

## Server wiring (machine mode)

The production chat pipeline (`ROCKO_PIPELINE=v9`, see `render.yaml`) spawns
this harness per turn:

```bash
python3 rocko-v9/rocko.py --json --prompt "..."
```

`--json` keeps the human echo off stdout and instead emits every trace event
as a JSON line, ending with `{"kind": "result", "text": ..., "summary": ...}`
(or `{"kind": "error", ...}`). The TypeScript bridge lives in
`server/lib/rocko/v9/kernel.ts`; it folds the conversation into the prompt,
maps events to the chat wire format and fills the pipeline metrics from the
run summary. Run traces land in the OS temp dir (`ROCKO_RUNS_DIR`).
`ROCKO_PYTHON` selects the interpreter, `ROCKO_V9_DIR` the harness location.

## Extending (v10 hooks)

- New tool: add a function in `harness/tools.py`, one line in `TOOLS`, one criteria entry in `harness/agent.py`.
- New fill job: add a spec in `harness/fills.py` — keep it narrow; the 1.7B earns its keep on constrained tasks only.
- Parallel turns (query fill + tool work), memory, and sub-agents all bolt onto the turn loop without touching it.
