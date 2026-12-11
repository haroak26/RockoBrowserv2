---
name: exploring-codebases
description: "Reads an unfamiliar codebase top-down before changing it: entry points, structure, conventions, then the relevant module. Use when the task involves a repo the transcript has not mapped yet; triggers on requests to find where something lives, how a feature works, or what a project does."
metadata:
  author: rocko
  version: "1.0"
---

# Exploring codebases

## When to use
- The task touches code whose structure is not yet in the transcript.
- Locating where a behavior lives is itself the task.

## Method
1. Map before diving: list top-level directories and infer the architecture (app, server, shared, tests).
2. Read the entry point and config files first; they name the frameworks and conventions.
3. Follow one path from entry to the code of interest, not many at once.
4. Before editing, find the closest existing pattern and mimic it.
5. Record the file paths and line-level facts you rely on.

## Quality bar
- Claims about code cite a file path.
- Conventions observed in neighbors override personal preference.

## Pitfalls
- Guessing structure from file names instead of reading entry points.
- Editing a module before finding its tests, which reveal intended behavior.
- Reporting a guess as a finding; say which parts were not read.
