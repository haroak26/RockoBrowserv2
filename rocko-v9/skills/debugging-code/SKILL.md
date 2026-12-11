---
name: debugging-code
description: "Debugs by hypothesis and evidence, not trial and error: reproduce, isolate, inspect state, fix the cause. Use for errors, crashes, wrong output, or flaky behavior; triggers on stack traces, error messages, it works on my machine, or reports that something broke."
metadata:
  author: rocko
  version: "1.0"
---

# Debugging code

## When to use
- Something errors, crashes, returns wrong output, or behaves inconsistently.

## Method
1. Reproduce with the smallest input that fails; a bug that cannot be reproduced cannot be confirmed fixed.
2. Read the actual error message and the exact line it names before theorizing.
3. Form one hypothesis at a time about the cause and state what evidence would confirm or kill it.
4. Inspect real state (logs, prints, intermediate values) instead of imagining it.
5. Fix the cause, not the symptom; the fix should make the failing case pass without breaking others.
6. Re-run the original failing input plus one nearby case that should still work.

## Quality bar
- The final report names the root cause in one sentence.
- If a hypothesis dies, say so and move to the next; do not cling.

## Pitfalls
- Random edits hoping something works; three failed attempts at the same idea means stop and rethink.
- Blaming the framework, cache, or environment before checking your own code.
- Fixing the error message away (try/except, default values) while the bug lives on.
