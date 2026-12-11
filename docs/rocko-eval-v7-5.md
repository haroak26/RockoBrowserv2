# Rocko pipeline eval: v7.5

Command: `npm run eval:rocko -- --pipeline=v7.5 --assert`

| Metric | v4 | v7 | v7.5 |
| --- | ---: | ---: | ---: |
| Fixtures passed | 5 / 5 | 6 / 6 | 6 / 6 |
| Tokens | 3,307 | 20,148 | 10,479 |
| Writer calls | 5 | 6 | 7 |
| Decision calls | 0 | 12 | 5 |

The v7.5 fixtures cover the fast path, research with evidence and citations, a fact-file dossier assembled by the skill, decision-model fallback, compact writer prompts, and the no-old-pipeline import rule. The reasoning-leak fixture also runs on v7.5: the first draft is pure analysis and the harness must suppress it before delivery. The utility gate is covered by unit tests: noise, identity questions and decision-flagged prompts never reach a writer call.

The token and latency numbers come from the mocked eval transport. They are useful for relative comparison, not as production billing data.
