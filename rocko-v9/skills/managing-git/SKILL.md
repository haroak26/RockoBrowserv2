---
name: managing-git
description: "Handles git safely: inspect before acting, prefer reversible operations, write precise commit messages. Use for commits, branches, merges, rebases, undoing mistakes, or diagnosing repo state; triggers on anything about version control history or working-tree state."
metadata:
  author: rocko
  version: "1.0"
---

# Managing git

## When to use
- The task involves commits, branches, history, or undoing git operations.

## Method
1. Inspect first: run status and diff before any state-changing command; know the current branch and dirty files.
2. Prefer reversible moves: a new branch over rewriting main, commit before rebase, stash before dangerous commands.
3. Never rewrite public history; rebase and amend only commits nobody else has.
4. Commit messages: one-line imperative summary under 72 chars, then a body explaining why, not what.
5. When undoing: check reflog before panicking; the work is almost always recoverable.

## Quality bar
- Each commit is one logical change that builds and passes alone.
- Secrets and generated artifacts stay out of the diff.
- Say exactly what command you would run and what it will change.

## Pitfalls
- Force-pushing to a shared branch.
- Blind copy-paste of a Stack Overflow git recipe without reading what it does.
- Committing half a feature because it is Friday.
