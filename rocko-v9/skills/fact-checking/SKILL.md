---
name: fact-checking
description: "Verifies a specific claim before it is repeated in an answer: finds the primary source, checks dates and scope, and grades confidence. Use when the user states a fact to confirm, quotes a figure or benchmark, or when the transcript contains conflicting information about the same thing."
metadata:
  author: rocko
  version: "1.0"
---

# Fact-checking

## When to use
- A specific claim, figure, date, or quote must be confirmed before use.
- Two sources in the transcript disagree.

## Method
1. Restate the claim in one sentence with its exact numbers and scope.
2. Search for the primary source: official documentation, changelog, paper, dataset, or press release.
3. Check three things: date (is it current), scope (which versions, regions, configurations), and definition (does the source measure what the claim says).
4. Grade the result: confirmed (primary source matches), likely (consistent but not primary), disputed (sources conflict), or unverified.
5. Report the grade and the source, not just true or false.

## Quality bar
- A claim is confirmed only by the primary source, not by how many blogs repeat it.
- Note the as-of date of the fact.

## Pitfalls
- Confirming a different, easier claim than the one asked.
- Treating an old source as current without checking for a newer one.
- Forgetting that benchmarks depend on configuration; report conditions.
