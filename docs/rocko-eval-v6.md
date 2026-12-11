# Rocko pipeline eval: v6

Generated: 2026-11-16  
Command: `npm run eval:rocko -- --pipeline=v6`

## Summary

| Metric | v6 |
| --- | ---: |
| Fixtures passed | 5 / 5 |
| Total tokens | 7,389 |
| Model calls | 5 |
| Decision calls | 9 |

v6 spends one extra d1.1 call per non-visual fixture on the post-draft review. That is the deliberate cost of checking the work before it reaches the user. Visual turns use deterministic schema validation instead of a model review.

## Per fixture

| Fixture | Result | Tokens | Model calls | Decision calls |
| --- | --- | ---: | ---: | ---: |
| pitch-deck-email | PASS | 1,518 | 1 | 2 |
| itinerary-repetition | PASS | 1,741 | 1 | 2 |
| factual-lookup | PASS | 1,475 | 1 | 2 |
| dashboard | PASS | 1,264 | 1 | 1 |
| simple-answer | PASS | 1,391 | 1 | 2 |

## Invariants checked

1. No visible `reasoning` events.
2. No `patch` or `replace` events.
3. No `triage_*` events.
4. One delivery stream per turn.
5. Route and format match the fixture expectation.
6. Every non-visual fixture emits a review activity before presentation.
7. Every fixture emits live task, skill and presentation activities.
8. Raw OpenUI scaffolding and repeated paragraphs are removed before delivery.
9. Visual requests compile to OpenUI and do not need a second chat call.

## Comparison

| Pipeline | Fixtures | Total tokens | Model calls | Decision calls | Review step |
| --- | ---: | ---: | ---: | ---: | --- |
| v1 | 3 / 5 | 16,257 | 5 | 10 | verifier agent |
| v2 | 5 / 5 | 3,211 | 5 | 5 | none |
| v3 | 5 / 5 | 10,735 | 5 | 17 | verifier agent |
| v4 | 5 / 5 | 3,307 | 5 | 0 | none |
| v6 | 5 / 5 | 7,389 | 5 | 9 | d1.1 review |

v6 is heavier than v4 on purpose: it buys a visible plan, a visible review and a bounded retry loop. It is still less than half of v3's decision overhead and well below v1 token usage.

## Limitations

- The model and search APIs are mocked with deterministic fixtures. Token counts and pass/fail results measure routing, prompts, guards and loop overhead, not live answer quality.
- Latency is not representative because fixtures return immediately.
- Live quality should be checked with `npm run e2e:rocko:v6` and a real golden set.

## Reproduce

```bash
npm run eval:rocko -- --pipeline=v6
npm run eval:rocko -- --pipeline=all --assert
```
