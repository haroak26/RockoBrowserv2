# Rocko v7.5: the decision runtime

Status: v7.5 is implemented behind `ROCKO_PIPELINE=v7`; v6 remains the default rollback path.

v7.5 turns the decision model into the control plane. The decision model does not write prose. It produces a typed Turn Contract, the contract compiler turns that into an execution plan, LFM3-1.7B writes the answer, and a post-stream verification pass marks the answer as verified, caveated, unverified or failed.

## Loop

```
normalize + deterministic signals
  -> one d1.2-ultra Turn Contract call
     (task profile, sensitivities, skills, effort, clarification, entity kind)
  -> deterministic contract compiler
  -> evidence fan-out (search + images + fetch)
  -> LFM3-1.7B writer buffers the first sentence
  -> reasoning opening: one answer-only rewrite before delivery
  -> stream or present the finished answer
  -> deterministic checks + one d1.2-ultra verification batch
  -> reasoning check / draft_kind: auto-replace with a corrected answer
  -> verification event + optional user-triggered repair for other failures
  -> done
```

## Task profiles

The planner chooses one of 16 task profiles:

`normal`, `explain`, `research`, `current_events`, `fact_check`, `fact_file`, `compare`, `analyze`, `recommend`, `plan`, `create`, `message`, `code`, `visual`, `action`, `transform`, `attachment_analysis`.

`political`, `high_stakes`, `contested`, `breaking` and `personal_data` are sensitivity overlays. They add evidence requirements, writer rules, verification checks and, for political and high-stakes, guarded streaming.

## Skills

v7 asks for a multi-label skill choice and compiles up to three skills: one primary plus up to two compatible support skills. The new skill packs live in `server/lib/rocko/v7/resources.ts` and include checklists, short exemplars, format contracts and common failures.

New skills include `fact-file`, `image-led-profile`, `timeline`, `comparison-matrix`, `decision-matrix`, `how-to-guide`, `checklist`, `source-backed-brief`, `political-balance-brief`, `high-stakes-explainer` and `test-plan`.

Fact files use one of four variants chosen from the entity kind, the request and the current month: snapshot, timeline-first, numbers-first and Q&A. The core verification sections stay stable; the variant changes the layout so different entities do not look identical.

## Evidence

Evidence is gathered in parallel:

- web search and image search run together;
- pages are read after web results;
- sources are deduplicated, ranked by host quality, freshness and excerpt quality;
- image URLs are kept in the numbered notes so the writer never has to invent one.

## Answer style

Sources are for the chain-of-thought trace only. The answer may carry number-only citations like `[1]` after externally verifiable claims, but it must not contain a Sources, References or Citations section, source titles, raw source URLs or long source quotations.

The writer is told to explain the answer in its own words: a direct answer, then the substance, context or implication. Short source quotations are allowed only when the exact wording matters. A deterministic pass strips trailing source sections and non-numeric citation formats, while keeping number-only markers.

Lists are normalized before rendering: bullets get one item per line, a space after the marker, and a blank line before and after the list. Invisible spacing characters are removed at the model boundary and again in the sanitizer.

## Reasoning-leak gate (v7.5)

The writer sometimes returned its internal analysis as the answer, especially on short prompts. v7.5 adds a pre-delivery gate:

- The opening is buffered for about 200-250 characters, or until the first real sentence.
- `shared/reasoning.ts` detects meta openings such as “The user is asking…”, “We need to…”, “I should start…”, “Let me…”, “Analysis:” and “Step 1: …”.
- If the opening is reasoning, the turn is not streamed. The writer gets one bounded rewrite: “The previous draft was analysis, not a finished answer. Return only the final answer.”
- The decision model also classifies every non-visual draft as `finished_answer`, `analysis`, `plan`, `notes`, `refusal` or `too_short`. A non-answer classification triggers the same repair.
- Already-streamed answers are replaced with the corrected answer using a `replace` event.
- If the rewrite also fails, the deterministic preamble stripper is used. If nothing usable remains, the answer is replaced with a short failure message, never the reasoning.
- The local browser model uses the same first-sentence gate and one local retry without a server call.
- Thinking is off for `normal`, `explain`, `transform`, `message` and short non-code/non-research prompts. Code and research keep their existing behavior, with `ROCKO_V7_THINKING` still able to force it on or off.

## Local model in the browser

Users can download and run LFM3-1.7B in their browser with Transformers.js and WebGPU. The local model is optional and does not replace the server pipeline by default.

- Model: `onnx-community/LFM3-1.7B-ONNX`, `q4f16`, about 1.1 GB.
- Runtime: Transformers.js v4, WebGPU, inside a dedicated Web Worker.
- Cache: model files stay in browser storage; a second visit loads from cache.
- Remove: the Local model dialog has a two-step “Remove from browser” action that terminates the worker and clears Transformer/ONNX caches, IndexedDB and OPFS entries.
- Optimizations: lazy download, cached weights, worker isolation, short history (last 8 messages), 384/768 max new tokens, thinking off by default, `numThreads = 1` for runtime compatibility.
- Local mode is text-only. Attachments, web search and server verification still use the server.
- Local chat is marked “Not verified” in the verification card and never claims server verification.
- Chat history still syncs to the account when signed in; only inference stays on the device.

The API serves the ONNX runtime WASM and loader from `/api/onnx/...` (`server/routes/onnx-runtime.ts`), so the client bundle does not ship the ~26 MB WASM file. The app and API CSPs allow `worker-src 'self' blob:` and `'wasm-unsafe-eval'`.

## Attachments, images and files

Users can attach up to six files to a chat message. The client uploads them to `POST /api/chat/attachments`; the server stores them in object storage and returns absolute `/api/objects/chat-attachments/...` URLs.

- Text, Markdown, CSV, JSON, XML, code and log files are decoded directly.
- PDFs are read with `pdf-parse`; DOCX files are read with `mammoth`.
- Images are sent to `ROCKO_VISION_MODEL` (`lfm3-vl-2b` by default), which returns compact vision notes for the 1.7B writer.
- Image links pasted into the message are treated as remote image attachments and read the same way.
- When the planner chooses `attachment_analysis`, `lfm3-vl-2b` answers the request directly with the images and file text instead of only producing notes for the 1.7B writer.
- Attachment notes are included in the writer prompt as untrusted reference material, and attachment sources are added to the evidence pack for accuracy. Sources stay in the trace, not the answer.
- Verification checks that relevant attachments were used and that image claims are supported by the vision notes.
- Attachment-bearing turns are automatically routed to v7 even when `ROCKO_PIPELINE` is set to v6, because v6 does not consume attachments.

## Streaming and verification

The answer is streamed before semantic verification. The UI shows a small checking state for normal tasks and a prominent guarded banner for political and high-stakes tasks.

Verification returns:

- `pending`;
- `verified`;
- `partial` (caveats);
- `unverified` (the semantic pass did not complete);
- `failed`.

Checks are deterministic first (finished-answer opening, sections, no sources in the answer, quote padding, numbers, placeholders, length, duplicates, code fences, fact-file images, tool use) and semantic second (draft kind, readiness, missing sections, claim support, answer substance, political balance, high-stakes caution, fact-file accuracy, code quality, visual data).

Reasoning failures are repaired automatically before or after streaming, as described above. For other failures the answer stays visible, the UI shows the exact failed checks, and a **Fix answer** button runs one bounded repair through `POST /api/chat/repair`. Those non-reasoning fixes are only applied after the user asks.

## Files

- `server/lib/rocko/v7/plan.ts` — signals, candidate skills and the single decision call.
- `server/lib/rocko/v7/contract.ts` — contract compiler.
- `server/lib/rocko/v7/profiles.ts` — task and sensitivity profiles.
- `server/lib/rocko/v7/resources.ts` — skill packs and fact-file variants.
- `server/lib/rocko/v7/evidence.ts` — parallel evidence gathering and ranking.
- `server/lib/rocko/v7/turns.ts` — streaming writer and tool rounds.
- `server/lib/rocko/v7/verify.ts` — deterministic and semantic verification.
- `server/lib/rocko/v7/reasoning.ts` — re-export of the shared reasoning detector and stream gate.
- `shared/reasoning.ts` — reasoning detection, preamble stripping and the first-sentence gate used by server and browser.
- `server/lib/rocko/v7/repair.ts` — bounded answer repair, including the reasoning-only rewrite.
- `server/lib/rocko/v7/kernel.ts` — orchestration, pre-delivery reasoning repair and post-stream auto-replace.
- `server/lib/rocko/v7/tools.ts` — search, fetch, MCP, calculator and datetime tools.
- `server/lib/rocko/v7/vision.ts` — vision-model reader for attached images.
- `server/lib/rocko/v7/context-cache.ts` — short-lived repair context.
- `server/lib/chat-attachments.ts` — file detection, text/PDF/DOCX extraction and attachment prompt blocks.
- `server/routes/chat.ts` — `POST /api/chat/attachments` upload endpoint.
- `client/src/pages/chat/ChatPage.tsx` — verification card, guarded banner and collapsed trace.
- `server/tests/rocko-v7.test.ts` — v7 unit coverage.

## Configuration

The main flags are:

```bash
ROCKO_PIPELINE=v7
ROCKO_DECISION_MODEL=d1.2-ultra
ROCKO_DECISION_MODEL_FALLBACK=d1.2
ROCKO_VISION_MODEL=lfm3-vl-2b
ROCKO_V7_PLAN_TIMEOUT_MS=1400
ROCKO_V7_VERIFY_TIMEOUT_MS=1500
ROCKO_V7_VERIFY=1
ROCKO_V7_MAX_CLAIMS=8
ROCKO_V7_THINKING=auto
```

See `docs/environment-variables.md` for every v7 budget.
