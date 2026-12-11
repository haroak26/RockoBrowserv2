---
name: handling-json
description: "Designs and manipulates JSON carefully: schemas before payloads, consistent keys, strict parsing, no silent data loss. Use when creating or editing config files, API payloads, data files, or anything serialized; triggers on .json, schema, config, or payload in the task."
metadata:
  author: rocko
  version: "1.0"
---

# Handling JSON

## When to use
- JSON must be designed, written, parsed, or transformed.

## Method
1. Sketch the schema first: keys, types, which fields are optional, what a missing value means versus null versus empty string.
2. Keep key names consistent: one casing convention, plural or singular decided once per collection.
3. When parsing, decide up front what happens on unknown keys, wrong types, and missing fields; strictness beats surprise.
4. Validate structure before use; a payload that parses is not a payload that makes sense.
5. Serialize deterministically when output is compared or stored: stable key order, no trailing noise.

## Quality bar
- Dates in ISO 8601, money in minor units or explicit currency fields.
- No duplicate keys, which silently overwrite in most parsers.
- Samples in the transcript show both a normal and a minimal document.

## Pitfalls
- Null, absent, and empty conflated into one condition later.
- Unbounded nesting where a flat list would read and diff better.
- Numbers as strings to dodge precision issues, then forgetting they need casting.
