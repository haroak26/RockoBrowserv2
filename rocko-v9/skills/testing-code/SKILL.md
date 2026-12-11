---
name: testing-code
description: "Designs focused tests around behavior and edges: pick the framework already in use, cover the failure paths, keep tests fast and deterministic. Use when writing or reviewing tests; triggers on requests for coverage, unit tests, integration tests, or when a fix must be regression-proofed."
metadata:
  author: rocko
  version: "1.0"
---

# Testing code

## When to use
- Tests must be written, extended, or reviewed.

## Method
1. Use the test framework the project already uses; check config files and existing tests for the pattern.
2. List behaviors first, then write one test per behavior; name tests after the behavior, not the function.
3. Cover, in order: the main happy path, boundary values, empty and missing inputs, and the specific failure that motivated the change.
4. Keep each test independent: fresh fixtures, no shared mutable state, no ordering assumptions.
5. Run the suite after writing; a test you have not seen fail proves little.

## Quality bar
- Every test fails if the behavior it pins is broken (delete-one-line check when unsure).
- Deterministic: no sleeps, no live network, no random without a seed.
- Assertions check the meaningful value, not just that no exception was thrown.

## Pitfalls
- Testing implementation details, so refactors break tests while bugs slip through.
- Over-mocking until the test tests the mocks.
- Skipping the edge case that actually caused the original bug.
