import re

from . import llm

_THINKING = re.compile(r"<think(?:ing)?>[\s\S]*?</think(?:ing)?>", re.IGNORECASE)

_WORD_OPERATORS = (
    ("multiplied by", "*"),
    ("divided by", "/"),
    ("per cent of", "* 0.01 *"),
    ("percent of", "* 0.01 *"),
    ("modulo", "%"),
    ("times", "*"),
    ("plus", "+"),
    ("minus", "-"),
)


def _strip_thinking(text):
    return _THINKING.sub("", text or "").strip()


def calc_from_task(task):
    """Pull one arithmetic expression straight out of the task text."""
    text = str(task or "")
    if "CURRENT REQUEST:" in text:
        text = text.rsplit("CURRENT REQUEST:", 1)[-1]
    text = " ".join(text.lower().split())
    for phrase, symbol in _WORD_OPERATORS:
        text = re.sub(rf"\b{re.escape(phrase)}\b", f" {symbol} ", text)
    match = re.search(
        r"(?<![\w.])(\d+(?:\.\d+)?(?:\s*(?:\*\*|[+\-*/%])\s*\d+(?:\.\d+)?)+)",
        text,
    )
    if not match:
        return ""
    expr = re.sub(r"\s+", " ", match.group(1)).strip()
    if not re.fullmatch(r"[0-9+\-*/%(). ]+", expr):
        return ""
    if expr.count("(") != expr.count(")"):
        return ""
    return expr


_QUESTION = re.compile(r"^(?:what|which|who|when|where|why|how)\b", re.IGNORECASE)
_ANAPHORA = re.compile(r"\b(?:it|its|they|them|their|this|that|these|those)\b", re.IGNORECASE)


def quick_search_query(task):
    text = str(task or "")
    if "CURRENT REQUEST:" in text:
        text = text.rsplit("CURRENT REQUEST:", 1)[-1]
    text = " ".join(text.split())
    if (
        2 <= len(text.split()) <= 14
        and len(text) <= 120
        and _QUESTION.match(text)
        and not _ANAPHORA.search(text)
        and "http" not in text.lower()
    ):
        return text
    return ""


def _search_system(ctx):
    return (
        "You write one short web search query for the single most important fact still missing for the task. "
        "Output ONLY the query: plain text, no quotes, no explanation, at most 10 words. Do not repeat earlier queries."
    )


def _search_user(ctx):
    parts = [f"Task: {ctx['task']}"]
    known = (ctx.get("transcript") or "").strip()
    if known:
        parts.append(f"Already known (recent observations): {known[:1200]}")
    ran = ctx.get("queries") or []
    if ran:
        parts.append("Queries already run (do not repeat): " + " | ".join(ran[-5:]))
    parts.append("Query:")
    return "\n".join(parts)


def _search_validate(q):
    words = q.split()
    lowered = q.lower()
    return (
        1 <= len(words) <= 12
        and 3 <= len(q) <= 120
        and not lowered.startswith(("http", "task:", "query:"))
    )


_SEARCH_LEAD = re.compile(
    r"^(?:search(?:\s+for)?|look\s+up|find|tell\s+me\s+about|compare)\s+",
    re.IGNORECASE,
)


def _search_fallback(ctx):
    text = str(ctx.get("task") or "")
    if "CURRENT REQUEST:" in text:
        text = text.rsplit("CURRENT REQUEST:", 1)[-1]
    text = _SEARCH_LEAD.sub("", " ".join(text.split()).strip())
    words = text.strip(" .?!").split()[:14]
    return (" ".join(words)[:120]).strip() or "the task"


def _calc_system(ctx):
    return (
        "You translate the task into exactly one arithmetic expression using only digits, "
        "spaces, and + - * / // % ** ( ). Output ONLY the expression, nothing else."
    )


def _calc_user(ctx):
    return f"Task: {ctx['task']}\nExpression:"


def _calc_validate(s):
    return bool(s) and len(s) <= 80 and all(ch in "0123456789+-*/%(). " for ch in s) and s.count("(") == s.count(")")


def _calc_fallback(ctx):
    return calc_from_task(ctx.get("task"))


def _compact_system(ctx):
    return (
        "You compress tool observations for an AI agent. Keep every concrete fact, number, URL, and source title. "
        "Remove repetition and dead ends. Output plain text only, under 150 words."
    )


def _compact_user(ctx):
    return f"Task: {ctx['task']}\nObservations:\n{ctx['content'][:12000]}\nSummary:"


def _compact_validate(s):
    return 40 <= len(s) <= 3000


def _compact_fallback(ctx):
    return ctx["content"][:6000]


SPECS = {
    "search_query": {
        "system": _search_system,
        "user": _search_user,
        "validate": _search_validate,
        "fallback": _search_fallback,
        "single_line": True,
        "max_tokens": 64,
        "timeout": 10,
    },
    "calc_expression": {
        "system": _calc_system,
        "user": _calc_user,
        "validate": _calc_validate,
        "fallback": _calc_fallback,
        "single_line": True,
        "max_tokens": 64,
        "timeout": 10,
    },
    "compact": {
        "system": _compact_system,
        "user": _compact_user,
        "validate": _compact_validate,
        "fallback": _compact_fallback,
        "single_line": False,
        "max_tokens": 900,
        "timeout": 30,
    },
}


def run(spec_name, ctx, cfg, mock=None, trace=None):
    spec = SPECS[spec_name]

    def on_usage(u):
        if trace is None:
            return
        usd = u.get("cost")
        if not isinstance(usd, (int, float)):
            usd = (
                u.get("prompt_tokens", 0) * cfg.fill_price_in
                + u.get("completion_tokens", 0) * cfg.fill_price_out
            ) / 1_000_000
        trace.ledger.add(
            "fill",
            usd=usd,
            input_tokens=u.get("prompt_tokens", 0),
            output_tokens=u.get("completion_tokens", 0),
            model=cfg.fill_model,
        )

    attempts = max(1, int(getattr(cfg, "fill_retries", 1)) + 1)
    last_error = None
    for _ in range(attempts):
        try:
            text = llm.ask(
                "fill",
                spec["system"](ctx),
                spec["user"](ctx),
                cfg,
                mock=mock,
                temperature=0.1,
                max_tokens=spec.get("max_tokens", 256),
                raw=True,
                timeout=spec.get("timeout", cfg.fill_timeout),
                retries=0,
                thinking=False,
                on_usage=on_usage,
            )
        except Exception as error:
            last_error = error
            continue
        text = _strip_thinking(text)
        if spec["single_line"]:
            value = text.strip().strip('"').strip("'")
            value = value.splitlines()[0].strip() if value else ""
        else:
            value = text.strip()
        if value and spec["validate"](value):
            if trace is not None:
                trace.event("fill", task=spec_name, value=value[:200])
            return value
    fallback = spec["fallback"](ctx)
    if trace is not None:
        event = {"task": spec_name, "value": fallback[:200], "fallback": True}
        if last_error is not None:
            event["reason"] = f"{type(last_error).__name__}: {last_error}"[:160]
        trace.event("fill", **event)
    return fallback
