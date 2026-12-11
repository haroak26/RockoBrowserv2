import re

from . import decisions

USEFUL_THRESHOLD = 0.5

_MATH = re.compile(r"\d\s*(?:\*\*|[+\-*/x×÷%])\s*\d|\b(?:times|plus|minus|divided by|percent of)\b", re.IGNORECASE)
_URL = re.compile(r"https?://|\bwww\.", re.IGNORECASE)
_AGENTIC_HINTS = (
    "news",
    "latest",
    "current",
    "today",
    "recent",
    "price",
    "weather",
    "release",
    "compare",
    "research",
    "source",
    "link",
    "look up",
    "search",
    "verify",
    "fact check",
    "how much",
    "calculate",
)


def _heuristic(prompt):
    text = " ".join(str(prompt or "").split())
    lowered = text.lower()
    useful = bool(re.search(r"[A-Za-z]", text)) and len(text) >= 2
    agentic = bool(
        _MATH.search(text)
        or _URL.search(text)
        or any(hint in lowered for hint in _AGENTIC_HINTS)
    )
    return {"useful": useful, "mode": "agentic" if agentic else "direct"}

QUESTIONS = {
    "useful": {
        "type": "noul",
        "instructions": "Does the message contain a specific, actionable request an assistant could work on? A greeting alone, an empty message, or unintelligible text is not actionable.",
    },
    "mode": {
        "type": "choice",
        "instructions": "Which kind of handling does this request need?",
        "criteria": {
            "direct": "General knowledge alone answers it: definitions, explanations, opinions, or creative writing. Never pick direct when the message asks for an exact numeric result that must be computed.",
            "agentic": "The answer benefits from tools: current events, recent releases or versions, facts worth verifying, research, comparisons, multi-step work, or any exact arithmetic on the numbers in the message that should be evaluated with a calculator.",
        },
    },
}


def gate(prompt, cfg, trace, mock=None):
    try:
        answers = decisions.ask(prompt, QUESTIONS, cfg, mock=mock, trace=trace)
    except Exception as error:
        fallback = _heuristic(prompt)
        trace.event(
            "triage_fallback",
            reason=f"{type(error).__name__}: {error}"[:160],
            mode=fallback["mode"],
        )
        trace.event(
            "triage",
            useful=fallback["useful"],
            mode=fallback["mode"],
            p_useful=1.0 if fallback["useful"] else 0.0,
            p_mode="decision unavailable",
        )
        return fallback
    useful_p = float(answers.get("useful", {}).get("noul") or 0.0)
    mode_answer = answers.get("mode", {})
    mode = mode_answer.get("choice") or "direct"
    useful = useful_p >= USEFUL_THRESHOLD and mode in ("direct", "agentic")
    trace.event(
        "triage",
        useful=useful,
        mode=mode,
        p_useful=round(useful_p, 3),
        p_mode=decisions.fmt_probs(mode_answer),
    )
    return {"useful": useful, "mode": mode}
