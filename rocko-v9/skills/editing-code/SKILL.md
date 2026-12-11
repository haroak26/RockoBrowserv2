---
name: editing-code
description: "Makes small, safe, convention-matching code changes and verifies them. Use when the task is to fix, extend, or refactor existing code; triggers on bug reports, feature additions, rename requests, or any diff to a source file."
metadata:
  author: rocko
  version: "1.0"
---

# Editing code

## When to use
- The task changes existing source files.

## Method
1. Reproduce or at least define the problem with one concrete input and expected output.
2. Read the target function and its callers before changing it; check for tests that pin its behavior.
3. Make the smallest change that solves the task; no drive-by refactors.
4. Match surrounding style: naming, error handling, quotes, indentation.
5. Verify: run the relevant test or check, or trace the change by hand if nothing runnable exists.
6. Summarize the diff: which files, what changed, why.

## Quality bar
- One logical change per edit; unrelated cleanup goes unmade.
- New code handles the empty, missing, and boundary cases the old code handled.
- A change without verification is incomplete.

## Pitfalls
- Editing the symptom site when the cause is a level up.
- Breaking callers by changing a signature without checking each use.
- Skipping verification because the change looks obviously right.
