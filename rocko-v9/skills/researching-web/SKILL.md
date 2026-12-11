---
name: researching-web
description: "Runs multi-source web research: plans queries, searches, fetches promising pages, and cross-checks claims before answering. Use for current events, recent releases or versions, prices, benchmarks, statistics, or any fact that may have changed; triggers on words like latest, current, news, today, or when the user asks to research a topic."
metadata:
  author: rocko
  version: "1.0"
---

# Researching the web

## When to use
- The task depends on facts newer or more specific than general knowledge.
- The user asks to research, compare, or verify something current.

## Method
1. State what is unknown, then search for it. One unknown per search.
2. Prefer queries of 3-8 specific words: names, versions, dates, domain terms.
3. Skim result titles and snippets; fetch a page only when its snippet looks load-bearing.
4. Cross-check: any claim that matters must appear in two independent sources, or come from the primary source itself (vendor docs, changelog, official page).
5. Record title and URL of every source used in the transcript.

## Quality bar
- Distinguish primary sources (official docs, changelogs, papers) from aggregators and blog posts; prefer primary.
- Note publication dates; a 2024 page may be wrong for a 2026 question.
- Say plainly when sources conflict and which one you trust and why.

## Pitfalls
- Do not stack searches on the same phrasing; vary terms or move on.
- Do not fetch pages you will not read; each fetch costs budget.
- Never report a number or date that does not appear in the transcript.
