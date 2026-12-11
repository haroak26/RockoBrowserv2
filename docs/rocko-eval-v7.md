# Rocko pipeline eval: v7.5

Command: `npm run eval:rocko -- --pipeline=v7`

The v7 eval is mocked and does not call the live Liquid API. It exercises the Turn Contract planner, skill stacking, evidence fan-out, streamed delivery, sanitization/replace, and post-stream verification.

| Metric | v7 |
| --- | --- |
| Fixtures passed | 6 / 6 |
| Total tokens | 20,148 |
| Writer calls | 7 |
| Decision calls | 12 |
| Verification | deterministic + d1.2-ultra batch, including `draft_kind` |
| Streamed delivery | yes, with sanitizing or reasoning-repair replaces when needed |

## What the fixtures cover

- **pitch-deck-email** — message task, email skill, typo normalization.
- **itinerary-repetition** — plan task, repeated-paragraph cleanup, single delivery.
- **factual-lookup** — research task, web route, evidence handoff.
- **dashboard** — visual task, JSON visual compilation.
- **simple-answer** — Normal task, direct answer, verification.
- **reasoning-leak** — first draft is analysis; v7.5 buffers it, runs the answer-only rewrite and delivers only the clean answer. This fixture is v7-only.

## Strategic verification fixtures

These live in `server/tests/rocko-v7.test.ts` rather than the shared eval fixtures:

- political research uses guarded streaming and asks for balance/perspectives;
- fact files gather web and image evidence and ask for entity/fact/image checks;
- attachment analysis routes directly through the vision model;
- typed constraints extract budget, deadline, recipient and length;
- failed verification keeps the streamed answer and reports the failed checks;
- decision-model failure falls back to a local plan and marks verification unverified.

## Assertions

Each v7 run must include:

- a `plan` event with `pipeline: "v7"`;
- a pending `verification` event;
- a final `verification` event;
- a `verify` activity;
- no patch or reasoning events;
- at most two `replace` events in v7: one for sanitized final text and one for a reasoning repair.

Run the shared gate with:

```bash
npm run eval:rocko -- --pipeline=all --assert
```

Live e2e is intentionally not part of this iteration.
