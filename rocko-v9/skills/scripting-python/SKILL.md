---
name: scripting-python
description: "Writes small, dependency-light Python: stdlib first, explicit over clever, argparse for CLIs. Use when the task needs a utility script, data transformation, or automation; triggers on requests to write, sketch, or fix a Python program."
metadata:
  author: rocko
  version: "1.0"
---

# Scripting Python

## When to use
- A utility script, data transform, or small automation must be written in Python.

## Method
1. Name the inputs, outputs, and failure mode before writing code.
2. Stdlib first: os, sys, json, pathlib, collections, itertools cover most tasks; add a dependency only when the stdlib path is truly worse.
3. Structure: a main() that parses arguments, small pure functions that do one thing, no globals.
4. Handle the real errors: missing file, bad JSON, empty input; fail with a clear message, not a stack trace at 2am.
5. End every script with if __name__ == "__main__": so it is importable and testable.

## Quality bar
- Runs on the stated Python version; no version-gated syntax by accident.
- Functions return values instead of printing, so they compose.
- The happy path is obvious from reading main() top to bottom.

## Pitfalls
- One 200-line function with nested loops and inline SQL; split it.
- Swallowing exceptions with bare except: pass.
- Forgetting that pathlib exists and hand-rolling string path surgery.
