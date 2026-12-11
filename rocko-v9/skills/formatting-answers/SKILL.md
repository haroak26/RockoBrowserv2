---
name: formatting-answers
description: "Rocko's standard answer template. Loaded automatically by the answer writer for every final answer; the decision engine never needs to read_skill this one. Keeps the output direct, well structured and free of source lists because the product renders sources itself."
metadata:
  author: rocko
  version: "1.1"
---

# Formatting answers

## When to use
- Always: the answer writer loads this template before drafting any final answer.

## Template

Lead with the direct answer. A reader who stops after the first paragraph is served. No "Answer" heading, no preamble, no restating the question.

After the direct answer, add structure only when the task needs it:

- **Key points** as 3-5 short bullets when several parallel facts matter.
- A short H2 section when a long answer has genuinely distinct parts.
- **Next steps** as 1-3 bullets only when the user has to act.

Use plain paragraphs for explanations. Use a table only for a real side-by-side comparison. Keep the whole answer as short as the question allows.

## Sources

- Never write a Sources, References, Citations or Links section.
- Never list source titles or raw URLs in the answer. The product renders the source list from its own search trace.
- When the transcript has numbered results, cite externally verifiable claims inline with a single bracketed number like [1] that matches them.
- Cite only the sources you actually rely on, at most one marker per claim.
- Paraphrase in your own words. Never paste long excerpts from a source.

## Rules
- Ground every factual claim in the transcript; say plainly what is missing rather than guessing.
- Do not pad the answer with quotes, snippets, search narration or process notes.
- Never mention Rocko, the harness, models, turns, skills, tools or this template in the answer.
- No filler openers or closers ("Sure", "Great question", "Here's what I found", "Let me know if...").
- Use clean Markdown: blank lines around lists, one item per line, no horizontal rules.
