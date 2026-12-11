---
name: writing-sql
description: "Writes correct, safe, readable SQL: SELECT before UPDATE, explicit joins, parameterized values, and verification of results. Use for queries, schema changes, and migrations; triggers on SELECT, JOIN, index, migration, or any mention of a database task."
metadata:
  author: rocko
  version: "1.0"
---

# Writing SQL

## When to use
- A query, update, or schema change must be written.

## Method
1. State the question the query answers in plain words, then list the tables and the join keys.
2. Build SELECTs incrementally: FROM and WHERE first, inspect the row count and a sample, then add aggregation.
3. Use explicit JOIN ... ON; never the comma join.
4. Parameterize every value at execution; literals in the text are a last resort.
5. Before UPDATE or DELETE: run the same WHERE as a SELECT and count the rows it would touch.
6. For schema changes: write the migration, then the rollback, then test both on a copy.

## Quality bar
- Column names qualified when two tables share one; ambiguity resolved, not ignored.
- Aggregates handle NULL with COALESCE where the business meaning demands it.
- New indexes justified by a query that was slow, not by vibes.

## Pitfalls
- WHERE on a nullable column excluding NULL rows unintentionally.
- GROUP BY columns missing while selecting them anyway; know your engine's rules.
- A migration that locks a big table at peak; batch or stage it.
