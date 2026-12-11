---
name: analyzing-data
description: "Analyzes datasets step by step: inspect the shape, clean deliberately, aggregate with sanity checks, and report uncertainty. Use for summaries, comparisons, trends, or questions about a table, CSV, log, or dataset; triggers on counts, percentages, averages, or what does the data say."
metadata:
  author: rocko
  version: "1.0"
---

# Analyzing data

## When to use
- The task asks what a dataset, log, or table contains or shows.

## Method
1. Profile before computing: row count, column types, distinct values, missing rates.
2. Clean with intent: record every drop, fill, or type cast and say how many rows each touched.
3. Aggregate the smallest question first, verify it on 5 hand-checked rows, then scale up.
4. Sanity-check every result: totals match known counts, percentages sum to 100, trends point the way the raw rows already suggested.
5. Report the sample size and date range behind every figure.

## Quality bar
- Distinguish median from mean and say which one you used and why.
- Correlation reported as correlation, never silently as cause.
- Anomalies are flagged, not quietly averaged away.

## Pitfalls
- Averages over bimodal data or long tails without mentioning it.
- Percentages on tiny denominators; 80 percent of 5 is not a trend.
- Charts or conclusions from rows that failed a join and vanished.
