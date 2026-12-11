---
name: reviewing-security
description: "Checks the common, real vulnerability classes before shipping: injection, auth gaps, secrets exposure, unsafe deserialization, and missing input limits. Use for security review of code or config, and as a pass before any change touching auth, user input, or data storage."
metadata:
  author: rocko
  version: "1.0"
---

# Reviewing security

## When to use
- Code, config, or a deployment touches user input, auth, secrets, or stored data.
- A security review or audit is explicitly requested.

## Method
1. Trace one untrusted value end to end: entry point, validation, storage, output. Every hop must either validate or escape it.
2. Check authz, not just authn: every endpoint and query answers "is this caller allowed this specific row", not merely "is this caller logged in".
3. Hunt secrets: keys, tokens, and passwords in code, config, logs, and error messages; flag each with its location.
4. Limit by default: input sizes, request rates, file types, and query fan-out all bounded.
5. Rank findings by exploit reality: reachable and likely beats theoretical and heroic.

## Quality bar
- Each finding names the file, the attack in one sentence, and the concrete fix.
- The report separates must-fix from hardening suggestions.

## Pitfalls
- Regex-based validation where a parser exists (email, URLs, JSON).
- Trusting server-side values that a client can influence: headers, hidden fields, JWT body claims.
- Sanitizing on output for one context (HTML) and assuming it covers others (SQL, shell).
