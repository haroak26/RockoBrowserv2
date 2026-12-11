# Rocko pipeline eval: v1, v2 and v3

Generated: 2026-11-16  
Command: `npm run eval:rocko -- --pipeline=all --assert`

## Summary

| Metric | v1 | v2 | v3 |
| --- | ---: | ---: | ---: |
| Fixtures passed | 3 / 5 | 5 / 5 | 5 / 5 |
| Total tokens | 16,257 | 3,211 | 10,735 |
| Model calls | 5 | 5 | 5 |
| Decision calls | 10 | 5 | 17 |

v3 passes every fixture. It costs more tokens than v2 because it runs the task, skill, research, writer and verifier agents, and the extra revision pass when the draft needs one. That overhead is deliberate: v3 is the quality pipeline, v2 is the low-cost comparison path.

## Per fixture

| Fixture | v1 | v2 | v3 | v3 tokens | v3 decision calls |
| --- | --- | --- | --- | ---: | ---: |
| pitch-deck-email | FAIL | PASS | PASS | 1,878 | 3 |
| itinerary-repetition | FAIL | PASS | PASS | 2,707 | 4 |
| factual-lookup | PASS | PASS | PASS | 2,339 | 4 |
| dashboard | PASS | PASS | PASS | 2,038 | 3 |
| simple-answer | PASS | PASS | PASS | 1,773 | 3 |

## What v3 exercises

1. Task agent decisions for work, output, effort, structure, research, clarification, premise and thinking.
2. Skill agent selection from the 50-card library.
3. Route, format and search-budget planning.
4. Research evidence decisions and source notes for web turns.
5. A full LFM3-1.7B writer pass with the decision-built prompt and private draft buffer.
6. Verifier decisions and a hidden revision pass when the draft is weak.
7. The output guard, typo fixes, scaffolding removal, repeated-paragraph cuts and one clean delivery.
8. Visual JSON compilation for the dashboard fixture.

## Limitations

- The model and search APIs are mocked with deterministic fixtures. Token counts and pass/fail results measure pipeline routing, guards, prompts and overhead.
- Latency is not representative of live model response time because fixtures return immediately.
- Live answer quality still needs a golden set against the real Liquid and Parallel APIs.

## Reproduce

```bash
npm run eval:rocko -- --pipeline=v3
npm run eval:rocko -- --pipeline=all --assert
```

The assert mode requires every v2 and v3 fixture to pass, and keeps the v2 token-reduction gate at 20% or more when v1 and v2 both run.
