---
name: integrating-apis
description: "Plans REST and API integrations before calling: read the docs, auth first, handle errors and rate limits, retry safely. Use when calling or wiring up any external API or webhook; triggers on requests, endpoints, API keys, webhooks, or HTTP status codes."
metadata:
  author: rocko
  version: "1.0"
---

# Integrating APIs

## When to use
- An external API must be called, wired up, or debugged.

## Method
1. Read the provider's docs for the exact endpoint before writing code: method, path, auth scheme, required headers, pagination.
2. Get auth right first with the smallest request (a health or list call) before touching real data.
3. Send only the documented fields; extra fields are not harmless, some providers reject or, worse, silently interpret them.
4. Handle the statuses by class: 4xx means fix the request (do not retry blind), 5xx and timeouts mean retry with backoff, 429 means honor the rate limit and slow down.
5. Log request id or correlation header from the response so failures can be traced to the provider's side.

## Quality bar
- Secrets in headers or env vars, never in URLs or logs.
- Timeouts set on every call; a hung request is an outage.
- Pagination and empty result pages handled on day one.

## Pitfalls
- Retrying a non-idempotent POST after an ambiguous timeout; that is how double charges happen.
- Assuming JSON without checking Content-Type.
- Hardcoding the base URL, leaving no way to point at a sandbox.
