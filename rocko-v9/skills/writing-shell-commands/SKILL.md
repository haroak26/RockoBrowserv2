---
name: writing-shell-commands
description: "Composes shell commands that are safe, quoted, and idempotent before they run. Use for one-liners, pipelines, file operations, or cron scripts; triggers on requests to find, batch-process, move, or transform files and processes from the command line."
metadata:
  author: rocko
  version: "1.0"
---

# Writing shell commands

## When to use
- The task needs shell one-liners, pipelines, or small scripts.

## Method
1. Say what the command must do in one sentence, then build it left to right.
2. Quote every variable expansion and path with spaces: "$file", not $file.
3. Destructive operations (rm, mv overwrite, sed -i) get a dry run first: echo the targets, or use the tool's preview flag, then run for real.
4. Prefer tools that are idempotent: re-running the command should be safe.
5. For anything touching many files, test on a copy or with a sample of three.

## Quality bar
- The command works in POSIX sh unless bash is stated.
- globs that may match nothing are handled (find with -print0, or a null check).
- Output is predictable: either the changed artifacts or a summary count.

## Pitfalls
- Unquoted variables eating filenames with spaces; the classic.
- Forgetting that rm -rf on an unquoted glob expands before rm ever sees it.
- A pipeline that hides failures mid-stream; check exit codes or use set -o pipefail.
