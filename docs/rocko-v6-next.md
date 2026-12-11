# Rocko v6: comparison and next improvements

Status: planning note, not implemented  
Purpose: compare v6 with v5, capture the remaining architectural issues, and list the highest-leverage ways to make LFM3-1.7B produce better work.

## 1. v6 vs v5

v5 was a Claude Agent SDK harness pointed at Liquid through an in-process Anthropic-compatible proxy. v6 removes the SDK and makes the loop explicit.

| Dimension | v5 | v6 |
| --- | --- | --- |
| Harness | Claude Agent SDK, Anthropic-shaped proxy | Direct Liquid chat and decision calls |
| Control flow | SDK-managed multi-turn loop, mostly opaque | Explicit plan -> first move -> draft -> review -> present |
| Task planning | Local route and skill selection | d1.1 chooses task, one or two skills, first move |
| Review | None | d1.1 reviews every draft before the user sees it |
| Research | Model chose when to call tools | Deterministic first search when the plan says research, then native tools |
| Tools | SDK MCP server + search/fetch/image/skill tools | Native OpenAI-style tools + MCP, small per-turn budgets |
| Visibility | Final answer plus tool events at the end | Live task, skill, research, draft, review and present activities |
| Failure mode | SDK errors, max-turn errors, proxy translation issues | Fail-open at every decision, bounded turns, one delivery |
| Dependency | Heavy SDK + proxy | No agent SDK dependency |
| Debugging | SDK messages and proxy logs | Typed SSE steps, metrics, fallback reasons |
| Speed | SDK startup, proxy overhead, multi-turn tool loop | One plan, one writer, one review, deterministic search |
| Cost | SDK system/tool schema and extra turns | Focused skill/evidence prompts, one extra review call |

### Eval shape

The mocked eval does not include v5, so there is no direct v5 token number. The useful comparison is structural:

| Pipeline | Fixtures | Tokens | Writer calls | Decision calls | Review |
| --- | ---: | ---: | ---: | ---: | --- |
| v3 | 5 / 5 | 10,735 | 5 | 17 | d1.1 verifier |
| v4 | 5 / 5 | 3,307 | 5 | 0 | none |
| v6 | 5 / 5 | 7,389 | 5 | 9 | d1.1 review |

v6 is heavier than v4 on purpose. It buys a visible plan, a visible review and one bounded retry. It is still much cheaper than v3's decision chain and far more legible than v5's SDK loop.

## 2. Why v6 is simpler but more powerful

The 1.7B model is the ceiling. The leverage is not a longer prompt or more agents; it is the quality of the few resources placed in front of it:

- one clear task;
- one or two relevant skill cards;
- compact, dated, numbered evidence;
- a specific deliverable contract;
- a reviewer that catches the obvious miss before delivery;
- tools with small schemas and tight budgets.

v6 is simpler because the control flow is ordinary TypeScript. It is more powerful because every model call now has a job:

1. d1.1 turns a vague request into a task and skill choice.
2. The kernel gathers the minimum evidence.
3. LFM3-1.7B writes against a focused contract.
4. d1.1 checks the result and names the next move.

## 3. The old decision path is still doing too much

Current `server/lib/rocko/v6/plan.ts` does this:

1. runs the v4 `routeLocally` heuristic;
2. builds skill candidates;
3. asks d1.1 four questions: `task`, `primary_skill`, `support_skill`, `first_move`;
4. merges the d1.1 answer back into the local plan.

That means two routing layers exist before the first token. `routeLocally` can bias the candidate skills and the local fallback, and d1.1 can contradict it. This is the "old decision thing" that is no longer necessary now that the new plan sets the task.

### Recommended change

Make d1.1 the primary planner:

1. Build a keyword shortlist of skill candidates and a few query hints. Do not build a full route.
2. Ask d1.1 only for `task` and `primary_skill` (plus `support_skill` if needed).
3. Derive `move`, `lane`, `format` and `deliverable` deterministically from the task, skill and message:
   - research -> search;
   - action -> tool;
   - visual -> visual (search only when the message needs current data or a URL);
   - code/message/plan/create/answer -> answer;
   - explicit URL -> fetch.
4. Ask `first_move` only when the local derivation is genuinely ambiguous.
5. Use `routeLocally` only after a d1.1 timeout, never before it.

Expected result: one less decision question, no contradictory routing layer, lower plan latency, simpler code and a clearer `plan` event.

### Decision API note

`runDecision` currently posts to `/decisions/v1/systemone` with `state` and typed `questions`. If a newer task-setting decision primitive exists, add a narrow transport function and a feature flag:

```bash
ROCKO_V6_DECISION_API=systemone   # current
# ROCKO_V6_DECISION_API=task      # future, if documented
```

Keep the current path as the fallback until the new API has contract tests and an eval comparison. Do not migrate blind.

## 4. Highest-leverage improvements for LFM3-1.7B

Priority order. P0 items should happen before adding more model calls.

### P0: remove waste and instrument the loop

- Remove the pre-plan `routeLocally` pass as described in section 3.
- Log one structured line per turn: task, skills, move, source count, draft words, review verdict, retry count, per-stage latency, fallback reasons.
- Add plan/review contract tests for aliases and malformed answers.
- Keep the review at 800 ms and the plan at 1,100 ms; measure the timeout rate before changing them.
- Cache the skill candidate list per request; do not recompute normalization repeatedly.

### P1: give the model better resources, not more instructions

#### Evidence pack

- Prefer primary and official sources; rank by source type, freshness and excerpt quality.
- Deduplicate near-identical pages; keep one canonical URL.
- Extract tables, lists, dates and named numbers from pages instead of a flat text blob.
- Add a tiny "claim -> evidence" table to the prompt when the answer is factual:
  `claim | source number | date`.
- Flag stale sources and conflicts explicitly.
- Keep notes dated and short. A 1.7B model uses 1,500 focused tokens better than 5,000 noisy ones.

#### Skill packs

- Compile each skill into a compact resource pack: checklist, 2 short exemplars, format contract and one common failure.
- Include only the selected pack and one support pack.
- Add a golden answer per skill for eval, not for the prompt.
- This is likely the biggest quality win per token: examples teach 1.7B more than adjectives.

#### Answer skeleton

For each deliverable, add a three-line skeleton to the prompt:

```text
Direct answer or recommendation.
3-6 supporting points with numbers or evidence.
Next action or close.
```

For emails, plans and documents, make the skeleton specific to the deliverable, not generic.

#### Structured review packet

The reviewer currently returns only `ready`, `next` and `issue`. Extend it with compact choices:

- `missing_section`: none, answer, evidence, risks, next_steps, sources;
- `format_problem`: none, length, tone, structure, table, code;
- `unsupported_claim`: none, numbers, dates, names, quotes, causal claim;
- `one_line_fix`: a short directive.

Pass that packet into the next turn instead of a generic "revise" line. This gives the writer a concrete repair target.

### P1: make tool use reliable for a small model

- Shrink each per-turn tool list to the tools relevant to the task. A 1.7B model should not choose among 20 MCP tools when it needs one.
- Add a deterministic calculator for arithmetic, percentages, unit conversion and currency conversion with an explicit rate source.
- Add a date/time tool instead of relying on prompt dates.
- Add a code execution sandbox for code checks and data transforms, with a strict timeout and no network.
- Add a file/attachment reader for uploads.
- Add a citation verifier: reject `[n]` outside the evidence range; check that numbers in the draft appear in the notes.
- Repair malformed tool JSON once, then continue without tools. The Liquid client already retries tool rejection; add the same for bad arguments.
- Never expose a tool the prompt does not explain in one short line.

### P2: use the model's context window deliberately

- Add a prompt budgeter: allocate a maximum for core rules, skills, evidence, draft and review feedback.
- Summarize older conversation turns when history grows; do not truncate the most recent constraints.
- Keep a compact user profile: name, language, tone, recurring projects and preferences.
- Retrieve relevant past chats or project context with a small embedding index.
- For long attachments, extract a structured outline first and give the writer the outline plus selected passages.

### P2: adaptive reasoning and speculation

- Keep `thinking` off for simple answers and messages.
- Turn it on for research, code, high complexity and any turn where the reviewer asked for a revision.
- Add a fast path for low-risk direct answers: if the plan is answer, the draft is short, and there are no tools, run a deterministic review (length, placeholders, format, citations) before the d1.1 review. This can cut a decision call on the easiest requests without losing the review step.
- Start a speculative search while d1.1 plans when the local signals are strongly research (explicit URL, "latest", "news", "today"). Cancel or ignore it if the plan says answer. This hides search latency behind the plan.
- Cache search results and page text for a short TTL. Cache repeated skill packs.

### P2: quality controls that do not need another model

- Claim extraction + evidence matching for numbers, dates and names.
- Contradiction detector across sources.
- Long-quote and copyright guard (already present).
- Placeholder and meta-line guard (already present, with the tightened "Here is..." rule).
- Citation range guard (already present).
- Duplicate paragraph/shingle guard (already present).
- Format validator for code fences, tables, slide headings and email subject lines.

### P3: model-level leverage

- Log plan/review decisions and outcomes, then distill d1.1's task/review behavior into a smaller decision head or a LoRA adapter for 1.7B if the platform allows training.
- Build a golden set of 50-100 prompts across answer, research, email, plan, code, visual and action. Measure answer quality, citation validity, review retry rate, latency and tokens.
- Run pairwise comparisons: v6 vs v5, v6 with skill packs vs without, v6 with structured review vs current review.
- Do not add more agents. The next gain is resources and evaluation, not more orchestration.

## 5. Concrete implementation order

### Step 1: simplify the plan

Files:

- `server/lib/rocko/v6/plan.ts`
- `server/lib/rocko/v6/kernel.ts`
- `server/tests/rocko-v6.test.ts`

Changes:

- Build skill candidates and query hints only.
- Call d1.1 for `task` and `primary_skill` first.
- Derive move/lane/format/deliverable locally.
- Keep `routeLocally` as a timeout fallback.
- Add a test that a d1.1 answer does not call the local route first.
- Add a test that a timeout still produces a local plan.

### Step 2: structured review

Files:

- `server/lib/rocko/v6/review.ts`
- `server/lib/rocko/v6/kernel.ts`
- `server/lib/rocko/v6/prompts.ts`

Changes:

- Add the review packet questions.
- Build the next-turn directive from the packet.
- Keep the 800 ms cap and fail-open behavior.
- Add a test where the reviewer says "missing sources" and the next turn adds a Sources section.

### Step 3: skill packs and evidence pack

Files:

- `server/lib/rocko/v6/prompts.ts`
- `server/lib/rocko/v6/search.ts`
- new `server/lib/rocko/v6/resources.ts`
- eval fixtures

Changes:

- Compile the selected skill into a compact pack.
- Rank and compact evidence with dates and source types.
- Add examples for each deliverable.
- Measure token impact and quality on the golden set.

### Step 4: tool suite

Files:

- `server/lib/rocko/v6/tools.ts`
- `server/lib/rocko/v6/turns.ts`
- new `server/lib/rocko/v6/calculator.ts`
- new `server/lib/rocko/v6/datetime.ts`

Changes:

- Add calculator and date/time tools with tiny schemas.
- Add a per-task tool allowlist.
- Add malformed-argument repair.
- Add tests for arithmetic, dates and tool-argument rejection.

## 6. Metrics to track

Add these to the existing `done` log and eval report:

- plan task, skills and move;
- plan source (d1 vs fallback) and plan latency;
- source count, page count and whether evidence was sufficient;
- draft words and review verdict/issue;
- review latency and timeout rate;
- retry count and turn count;
- citation validity (cited sources exist);
- unsupported-number count from the deterministic checker;
- first-content latency and total latency;
- tokens by stage (plan, writer, review, safety);
- user-visible failure rate.

## 7. Acceptance criteria for the next iteration

- The plan makes no local routing decision before d1.1.
- A d1.1 plan timeout still produces a usable answer.
- The reviewer returns a structured packet in at least 90% of reviewed turns in the eval.
- Citation validity is 100% in the mocked eval and above 95% in the live golden set.
- No increase in empty answers or user-visible errors.
- Latency does not regress by more than 10% on direct answers.
- v6 remains under v3's decision overhead and under v5's dependency surface.

## 8. What not to do

- Do not add more agents or another orchestration layer.
- Do not stream unverified drafts to the user.
- Do not give the 1.7B model a huge tool list or a 50-skill prompt.
- Do not rely on model self-review for arithmetic, citations or current facts; use deterministic checks.
- Do not migrate the decision endpoint without a contract test and a feature flag.
- Do not trade reliability for a few hundred milliseconds.

## 9. Open questions

1. Is `/decisions/v1/systemone` still the intended decision API, or is there a newer task primitive to use?
2. Should the planner keep `first_move`, or should the kernel always derive it from task + skill + URL?
3. Should simple direct answers skip the d1.1 review and use a deterministic review instead, or does the product requirement mean every turn gets d1.1?
4. Is training/distilling a smaller task/review head allowed on the current Liquid plan?
5. What is the golden-set size and the target quality bar against v5?
