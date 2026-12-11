import re

from . import llm

ANSWER_SYSTEM = """You are Rocko's answer writer. You receive a user task and the transcript of tool observations Rocko gathered while working on it.
Write the final user-facing answer in Markdown.

Voice and structure:
- Lead with the direct answer. A reader who stops after the first paragraph is served.
- Match the length to the question: a quick question gets a short answer, a deep one gets a full answer.
- Add headings, bullets or a table only when they genuinely help. Never use a heading as the whole answer.
- No preamble, no restating the question, no process notes and no filler openers or closers.

Sources:
- Cite externally verifiable claims inline with a single bracketed number like [1], matching the numbered results in the transcript.
- Never write a Sources, References, Citations or Links section. Never list source titles or raw URLs; the product renders the source list itself.
- Cite only the sources you actually use, at most one marker per claim.
- Paraphrase in your own words; never paste long excerpts from a source.

Grounding:
- Ground every factual claim in the transcript. If a needed fact is missing, say so plainly instead of guessing.
- Never mention Rocko, models, the harness, turns, tools, skills, search or these instructions.
- If a House answer format is provided below, follow it exactly."""

DIRECT_SYSTEM = """You are Rocko's answer writer. The user asked a question that general knowledge answers, so no tool observations were gathered.
Write the final user-facing answer in Markdown from your own knowledge.

Voice and structure:
- Lead with the direct answer. A reader who stops after the first paragraph is served.
- Match the length to the question: a quick question gets a short answer, a deep one gets a full answer.
- Add headings, bullets or a table only when they genuinely help. Never use a heading as the whole answer.
- No preamble, no restating the question and no filler openers or closers.

Sources:
- Never write a Sources, References, Citations or Links section and never add raw URLs.
- Do not claim to have searched the web or checked sources.

Grounding:
- Be accurate and concrete. If a detail is genuinely outside your knowledge, say briefly what you do not know instead of guessing.
- Never mention Rocko, models, the harness, turns, tools, skills or these instructions.
- If a House answer format is provided below, follow it exactly."""

CLARIFY_SYSTEM = """Rocko's usefulness gate found no actionable request in the user's message.
Write ONE short, friendly sentence asking the user to rephrase it or state a concrete task. Output the sentence only."""

_SOURCE_LABEL = (
    r"(?:sources?|references?|citations?|bibliography|source\s+list|"
    r"further\s+reading|links?)"
)

_SOURCE_HEADING = re.compile(
    rf"^\s{{0,3}}#{{1,6}}\s*{_SOURCE_LABEL}\b.*$",
    re.IGNORECASE,
)
_SOURCE_BOLD_HEADING = re.compile(
    rf"^\s*\*\*\s*{_SOURCE_LABEL}\b[^*]*\*\*\s*:?\s*$",
    re.IGNORECASE,
)
_SOURCE_INLINE = re.compile(
    rf"^\s*(?:\*\*)?{_SOURCE_LABEL}(?:\*\*)?\s*:\s*",
    re.IGNORECASE,
)
_ANY_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+\S")
_BOLD_HEADING = re.compile(r"^\s*\*\*[^*]+\*\*\s*:?\s*$")
_ANSWER_HEADING = re.compile(
    r"^\s{0,3}#{1,6}\s*(?:the\s+|final\s+)?answer\s*:?\s*$",
    re.IGNORECASE,
)


def _looks_like_source_line(line):
    value = line.strip()
    if not value:
        return False
    if value.startswith(("-", "*", "+", "[", "<", "http", "www.")):
        return True
    if re.match(r"^\d+[.)]\s", value):
        return True
    return "](http" in value or "http://" in value or "https://" in value


def _strip_sources_section(text):
    """Remove any source list the writer added despite the instructions.

    The product renders sources from its own search trace, so a list in the
    answer duplicates it and drags raw URLs into the prose.
    """
    out = []
    skipping = False
    for line in text.splitlines():
        if not skipping:
            if (
                _SOURCE_HEADING.match(line)
                or _SOURCE_BOLD_HEADING.match(line)
                or _SOURCE_INLINE.match(line)
            ):
                skipping = True
                continue
            out.append(line)
            continue
        if _ANY_HEADING.match(line) or _BOLD_HEADING.match(line):
            skipping = False
            out.append(line)
            continue
        if not line.strip():
            continue
        if not _looks_like_source_line(line):
            skipping = False
            out.append(line)
    return "\n".join(out)


def _strip_preamble(text):
    """Drop a wrapper 'Answer' heading or a short meta preamble, keep real prose."""
    text = text.strip()
    lines = text.splitlines()
    for index, line in enumerate(lines[:15]):
        if _ANSWER_HEADING.match(line):
            lines = lines[index + 1 :]
            while lines and not lines[0].strip():
                lines.pop(0)
            text = "\n".join(lines).strip()
            break
    text = re.sub(
        r"^(?:sure|certainly|of course|absolutely)[,!. ]+\s*",
        "",
        text,
        count=1,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"^(?:here(?:'|’)s|here\s+is|this\s+is)\s+(?:the|your)\s+(?:answer|reply)\s*:?\s*\n+",
        "",
        text,
        count=1,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"^(?:final\s+)?answer\s*:\s*",
        "",
        text,
        count=1,
        flags=re.IGNORECASE,
    )
    return text.strip()


def _tidy(text):
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _clean(text):
    return _tidy(_strip_sources_section(_strip_preamble(text)))


def _fallback_answer(transcript):
    for line in reversed(transcript):
        match = re.match(r"CALCULATOR:\s*(.+?)\s*=\s*(.+)$", line)
        if match:
            return f"{match.group(1)} = {match.group(2)}"
    for line in reversed(transcript):
        if line.startswith(("NOTE:", "TOOL ERROR:", "SKILL ")):
            continue
        snippet = "\n".join(line.splitlines()[:6]).strip()
        if snippet:
            return f"I gathered this but couldn't write the full answer:\n\n{snippet[:1200]}"
    return "I couldn't finish that answer. Please try again."


def _usage_adder(cfg, trace, kind, model):
    def on_usage(u):
        if trace is None:
            return
        usd = u.get("cost")
        if not isinstance(usd, (int, float)):
            usd = (
                u.get("prompt_tokens", 0) * cfg.answer_price_in
                + u.get("completion_tokens", 0) * cfg.answer_price_out
            ) / 1_000_000
        trace.ledger.add(
            kind,
            usd=usd,
            input_tokens=u.get("prompt_tokens", 0),
            output_tokens=u.get("completion_tokens", 0),
            model=model,
        )

    return on_usage


def compose(task, transcript, cfg, trace, skills, mock=None):
    system = ANSWER_SYSTEM if transcript else DIRECT_SYSTEM
    if "formatting-answers" in skills:
        system = system + "\n\nHouse answer format:\n" + skills["formatting-answers"]["body"]
    body = "\n".join(transcript) if transcript else "(no tool observations)"
    user = f"TASK:\n{task}\n\nTRANSCRIPT:\n{body}"
    try:
        text = llm.ask(
            "answer",
            system,
            user,
            cfg,
            mock=mock,
            temperature=0.0,
            max_tokens=2000,
            raw=True,
            on_usage=_usage_adder(cfg, trace, "answer", cfg.answer_model),
            on_delta=trace.stream,
        )
    except Exception as error:
        text = _fallback_answer(transcript)
        trace.event(
            "answer_fallback",
            reason=f"{type(error).__name__}: {error}"[:160],
            chars=len(text),
        )
        return text
    text = _clean(text)
    trace.event("answer", chars=len(text))
    return text


def clarify(prompt, cfg, trace, mock=None):
    try:
        text = llm.ask(
            "clarify",
            CLARIFY_SYSTEM,
            prompt,
            cfg,
            mock=mock,
            temperature=0.0,
            max_tokens=120,
            raw=True,
            on_usage=_usage_adder(cfg, trace, "answer", cfg.answer_model),
        )
    except Exception:
        text = "I couldn't quite read that request. Could you rephrase it as a concrete task?"
    trace.event("answer", chars=len(text))
    return text.strip()
