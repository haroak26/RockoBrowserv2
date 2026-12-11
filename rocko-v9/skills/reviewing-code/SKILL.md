---
name: reviewing-code
description: "Reviews a diff or file in passes: correctness, security, readability, then style nits, always with reasons. Use when asked to review a pull request, diff, patch, or someone's code; triggers on requests for feedback, approval, or a second pair of eyes."
metadata:
  author: rocko
  version: "1.0"
---

# Reviewing code

## When to use
- A diff, patch, or file needs review feedback.

## Method
1. Understand intent first: read the description, then the whole diff once without commenting.
2. Pass 1, correctness: does it do what it claims, on the edges (null, empty, large, concurrent)?
3. Pass 2, risk: injection, secrets, auth, resource leaks, error paths that swallow failures.
4. Pass 3, readability: naming, dead code, and whether a maintainer in a year will follow it.
5. Order feedback: must-fix bugs first, then likely problems, then optional polish; mark each clearly.

## Quality bar
- Every point cites the file and line and says why it matters.
- Suggest the fix or sketch it when non-obvious.
- Praise what is genuinely well done, briefly and specifically.

## Pitfalls
- Style wars: the project's existing convention wins over personal taste.
- Nitpicking formatting when a correctness bug is sitting unnoticed.
- Reviewing only the lines changed, missing the callers whose assumptions moved.
