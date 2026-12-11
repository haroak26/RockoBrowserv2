# Rocko pipeline eval: v1 vs v2

Generated: 2026-11-16
Command: `npm run eval:rocko`
Source report: `.tmp/rocko-eval/1794830243250.json`

## Summary

| Metric | v1 | v2 | Delta |
| --- | ---: | ---: | ---: |
| Fixtures passed | 3 / 5 | 5 / 5 | +2 |
| Total tokens | 16,257 | 3,211 | -80.2% |
| Model calls | 5 | 5 | 0 |
| Decision calls | 10 | 5 | -5 |
| p50 completion time (mocked) | 3 ms | 6 ms | +3 ms |
| p95 completion time (mocked) | 41 ms | 19 ms | -22 ms |

v2 passes every fixture and uses 80.2% fewer tokens than v1.

## Per fixture

| Fixture | Pipeline | Result | Tokens | Model calls | Decision calls | Completion ms |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| pitch-deck-email | v1 | FAIL | 2,368 | 1 | 2 | 41 |
| pitch-deck-email | v2 | PASS | 755 | 1 | 1 | 19 |
| itinerary-repetition | v1 | FAIL | 2,437 | 1 | 2 | 4 |
| itinerary-repetition | v2 | PASS | 711 | 1 | 1 | 10 |
| factual-lookup | v1 | PASS | 4,437 | 1 | 2 | 3 |
| factual-lookup | v2 | PASS | 570 | 1 | 1 | 1 |
| dashboard | v1 | PASS | 2,602 | 1 | 2 | 1 |
| dashboard | v2 | PASS | 653 | 1 | 1 | 6 |
| simple-answer | v1 | PASS | 4,413 | 1 | 2 | 2 |
| simple-answer | v2 | PASS | 522 | 1 | 1 | 1 |

## v1 failures

### pitch-deck-email

- `excludes:putch`: the response still contains the misspelling.
- `deliverable:message`: v1 classified the request as `slides` instead of `message`.

### itinerary-repetition

- Raw OpenUI scaffolding leaked, including `Root = Stack(...)`.
- `Helper definitions` and `Final Answer:` leaked into the answer.
- The itinerary was repeated twice.

## Coverage

The eval exercises 5 fixtures:

1. `pitch-deck-email`: typo correction, email format, deliverable classification.
2. `itinerary-repetition`: raw scaffolding removal and duplicate-paragraph removal.
3. `factual-lookup`: a simple public-figure question that must route to web search.
4. `dashboard`: visual JSON compiled into a validated OpenUI source.
5. `simple-answer`: a short direct answer with no repetition.

## Limitations

- The model and web search are mocked with deterministic fixtures. Token counts and pass/fail results measure pipeline routing, guards, prompts and overhead.
- The latency numbers are not representative of live model response time because the fixtures return immediately.
- Live answer quality still needs a run against the real Liquid and Parallel APIs.

## Reproduce

```bash
npm run eval:rocko
```

To enforce the gates in CI or a local check:

```bash
npm run eval:rocko -- --assert
```

The assert mode requires every v2 fixture to pass and the v2 token reduction to be at least 20%.
