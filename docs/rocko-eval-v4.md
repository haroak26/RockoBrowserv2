# Rocko pipeline eval: v4

Generated: 2026-11-16  
Command: `npm run eval:rocko -- --pipeline=v4`

## Summary

| Metric | v4 |
| --- | ---: |
| Fixtures passed | 5 / 5 |
| Total tokens | 3,307 |
| Model calls | 5 |
| Decision calls | 0 |

v4 removes the task, skill and verifier decision calls from the default path. All five fixtures route locally, use one writer call, and deliver one clean answer. Research turns use one search request, plus an optional targeted follow-up when evidence is thin.

## Per fixture

| Fixture | Result | Tokens | Model calls | Decision calls |
| --- | --- | ---: | ---: | ---: |
| pitch-deck-email | PASS | 591 | 1 | 0 |
| itinerary-repetition | PASS | 747 | 1 | 0 |
| factual-lookup | PASS | 578 | 1 | 0 |
| dashboard | PASS | 852 | 1 | 0 |
| simple-answer | PASS | 539 | 1 | 0 |

## Invariants checked

1. No `reasoning` events.
2. No `patch` or `replace` events.
3. No `triage_*` events.
4. One delivery stream per turn.
5. Route and format match the fixture expectation.
6. Raw OpenUI scaffolding and repeated paragraphs are removed before delivery.
7. Visual requests compile to OpenUI and do not need a second chat call.

## Limitations

- The model and search APIs are mocked with deterministic fixtures. Token counts and pass/fail results measure routing, guards, prompts and overhead.
- Latency is not representative of live model response time because fixtures return immediately.
- Live answer quality still needs a golden set against the real Liquid and Parallel APIs.

## Reproduce

```bash
npm run eval:rocko -- --pipeline=v4
npm run eval:rocko -- --pipeline=all --assert
```

The assert mode requires every v2, v3 and v4 fixture to pass.
