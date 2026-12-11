---
name: crafting-regex
description: "Builds regular expressions deliberately: define the shape of a match, write it, then prove it with test pairs of should-match and should-not-match. Use for parsing, extraction, validation, and find-replace; triggers on requests to match a pattern in text."
metadata:
  author: rocko
  version: "1.0"
---

# Crafting regex

## When to use
- A pattern must match, extract, or replace parts of text.

## Method
1. Write down three strings that should match and three that should not; these are the contract.
2. Start with the most restrictive pattern that satisfies them; loosen only when the tests demand it.
3. Prefer explicit character classes ([0-9]) over shorthand where it aids reading, and non-greedy quantifiers when boundaries matter.
4. Anchor deliberately: ^ and $ change meaning per line vs whole string; state which flavor (Python re, grep, JavaScript) since it changes behavior.
5. Test the pairs before delivering; adjust until all six behave.

## Quality bar
- The pattern is documented with one sentence describing the shape it matches.
- Catastrophic backtracking avoided: no nested unbounded quantifiers on overlapping classes.

## Pitfalls
- Parsing structured formats (HTML, JSON) with regex at all; use the parser.
- . matching more than expected because DOTALL was not considered.
- Forgetting that digits and word boundaries vary by unicode flags.
