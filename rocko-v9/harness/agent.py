import re
import time
from urllib.parse import urlparse

from . import answer as answer_mod
from . import decisions, fills, tools
from .triage import gate

_URL_RE = re.compile(r"https?://[^\s<>()\"']+")
_WEAK_QUERY = re.compile(
    r"^(?:search(?:\s+for)?|look\s+up|find|compare|summari[sz]e|tell\s+me)\b",
    re.IGNORECASE,
)


def _weak_query(query):
    text = str(query or "").strip()
    return bool(
        _WEAK_QUERY.match(text)
        or len(text.split()) > 12
        or re.search(r"\b(?:and\s+)?then\b", text, re.IGNORECASE)
    )

ACTION_CRITERIA = {
    "search": "A fact needed for a complete answer is missing from the transcript or may have changed recently. Use at most two searches, and never repeat an earlier query.",
    "fetch": "A URL in the transcript is the primary source for details its snippet omits, and it has not been read in full yet.",
    "calc": "The task asks for an exact numeric result. The calculator evaluates it immediately, so do not load a skill first for simple arithmetic.",
    "read_skill": "The task needs a method or output format that a catalog skill describes. Never load a skill for simple arithmetic, a single lookup, a greeting, or an answer the transcript already supports.",
    "finish": "The transcript already supports a complete, grounded answer. Finish as soon as that is true; extra tools must add something material.",
}


def _page_label(url):
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        path = parsed.path.rstrip("/")
    except ValueError:
        return url
    if host.startswith("www."):
        host = host[4:]
    label = f"{host}{path}" if host and path else host or url
    return label[:60]


def _search_commentary(query, ok, count):
    if not ok:
        return f"I tried searching the web for “{query}”, but the search failed."
    if count:
        noun = "source" if count == 1 else "sources"
        return f"I searched the web for “{query}” and found {count} {noun}."
    return f"I searched the web for “{query}” and found no sources."


def _fetch_commentary(url, ok, chars):
    label = _page_label(url)
    if not ok:
        return f"I couldn't read {label}."
    if chars < 400:
        return f"I opened {label}, but it had little readable text."
    return f"I read {label}."


def _first_unfetched_url(transcript, fetched):
    for observation in transcript:
        for match in _URL_RE.findall(observation):
            url = match.rstrip(".,;:)]}")
            if url and url not in fetched:
                return url
    return ""


def _calc_commentary(out, ok):
    if ok and out.startswith("CALCULATOR:"):
        return f"I calculated{out[len('CALCULATOR:'):]}."
    return "I couldn't calculate that."


def _catalog_block(skills):
    return "\n".join(f"- {name}: {skill['description']}" for name, skill in skills.items())


def _state(prompt, skills, transcript, loaded, queries, fetched, turn, cfg):
    parts = [
        f"TASK:\n{prompt}",
        "",
        "AVAILABLE SKILLS (the harness can load any skill's full instructions):",
        _catalog_block(skills),
    ]
    parts.append("SKILLS ALREADY LOADED: " + (", ".join(loaded) if loaded else "none"))
    parts.append("SEARCH QUERIES ALREADY RUN: " + (" | ".join(queries) if queries else "none"))
    parts.append("URLS ALREADY FETCHED: " + (" | ".join(fetched) if fetched else "none"))
    parts.append("TRANSCRIPT OF OBSERVATIONS (oldest first):")
    if transcript:
        parts.extend(f"[{i}] {obs}" for i, obs in enumerate(transcript, 1))
    else:
        parts.append("(empty so far)")
    parts.append(f"STATUS: turn {turn} of {cfg.max_turns}.")
    return "\n".join(parts)


def _questions(skills, loaded, transcript):
    questions = {
        "action": {
            "type": "choice",
            "instructions": "Which single action best advances the task next? Keep the run short: one or two actions usually complete a task. If the most recent observations are NOTEs saying an action failed, a tool errored, or a query already ran, do not repeat that action. If the transcript supports the answer, choose finish.",
            "criteria": ACTION_CRITERIA,
        }
    }
    unloaded = [name for name in skills if name not in loaded]
    if unloaded:
        questions["skill"] = {
            "type": "choice",
            "instructions": "Which skill would most improve the remaining work? Pick one only when its method is genuinely needed; otherwise the answer is ignored.",
            "criteria": {name: skills[name]["description"] for name in unloaded},
        }
    if "http" in "\n".join(transcript[-3:]):
        questions["fetch_url"] = {
            "type": "text",
            "instructions": "If the best action is fetch, the exact URL from the transcript most worth reading in full. Otherwise the answer is not found.",
        }
    return questions


def _compact_transcript(prompt, transcript, cfg, mock_llm, trace):
    keep = transcript[-1]
    rest = transcript[:-1]
    summary = fills.run("compact", {"task": prompt, "content": "\n".join(rest)}, cfg, mock_llm, trace)
    trace.event("compact", chars=len(summary))
    return [f"COMPACTED EARLIER OBSERVATIONS:\n{summary}", keep]


def _end(trace, turns):
    trace.event("run_end", seconds=round(time.time() - trace.t0, 1), turns=turns, usd=round(trace.ledger.total(), 6))


def _cost_fields(trace):
    return {"cost": round(trace.ledger.total(), 6), "cost_report": trace.ledger.report()}


def run(prompt, cfg, trace, skills, mock_llm=None, mock_tools=None, mock_decisions=None):
    trace.event("run_start", prompt=prompt)
    tri = gate(prompt, cfg, trace, mock_decisions)
    if not tri["useful"]:
        text = answer_mod.clarify(prompt, cfg, trace, mock_llm)
        _end(trace, 0)
        return text, {"mode": "clarify", "turns": 0, "actions": [], "queries": [], "skills": [], "says": [], **_cost_fields(trace)}
    if tri["mode"] == "direct":
        text = answer_mod.compose(prompt, [], cfg, trace, skills, mock_llm)
        _end(trace, 0)
        return text, {"mode": "direct", "turns": 0, "actions": [], "queries": [], "skills": [], "says": [], **_cost_fields(trace)}

    transcript = []
    queries = []
    loaded = []
    fetched = []
    calculated = []
    actions = []
    says = []
    source_count = 0
    turns = 0
    finished = False

    while turns < cfg.max_turns:
        turns += 1
        state = _state(prompt, skills, transcript, loaded, queries, fetched, turns, cfg)
        questions = _questions(skills, loaded, transcript)
        try:
            answers = decisions.ask(state, questions, cfg, mock=mock_decisions, trace=trace)
        except Exception as e:
            transcript.append(f"NOTE: the decision engine failed ({e}); finishing with what was gathered.")
            finished = True
            break

        action_answer = answers.get("action", {})
        action = action_answer.get("choice") or "finish"
        if action not in ACTION_CRITERIA:
            action = "finish"
        confidence = action_answer.get("confidence")
        conf = f" (confidence {confidence:.2f})" if isinstance(confidence, (int, float)) else ""
        trace.event(
            "deliberation",
            turn=turns,
            text="considering the next action: "
            + decisions.fmt_probs(action_answer)
            + conf
            + ".",
        )

        skill = None
        if action == "read_skill":
            skill_answer = answers.get("skill", {})
            skill = skill_answer.get("choice")
            if skill not in skills or skill in loaded:
                skill = None
            trace.event(
                "deliberation",
                turn=turns,
                text="selecting a skill to load: " + decisions.fmt_probs(skill_answer) + ".",
            )

        if action == "search" and len(queries) >= 2:
            transcript.append("NOTE: reached the search limit; finishing with what is available.")
            finished = True
            break
        if action == "fetch" and len(fetched) >= 3:
            transcript.append("NOTE: reached the page-read limit; finishing with what is available.")
            finished = True
            break

        url = None
        if action == "fetch":
            fetch_answer = answers.get("fetch_url", {})
            candidate = str(fetch_answer.get("text") or "").strip()
            match = _URL_RE.search(candidate)
            if float(fetch_answer.get("found") or 0) >= 0.5 and match:
                url = match.group(0).rstrip(".,;:)]}")
            if not url or url in fetched:
                url = _first_unfetched_url(transcript, fetched)

        query = None
        if action == "search":
            ctx = {"task": prompt, "transcript": "\n".join(transcript[-3:]), "queries": queries}
            query = fills.quick_search_query(prompt) or fills.run(
                "search_query", ctx, cfg, mock_llm, trace
            )

        expr = None
        if action == "calc":
            expr = fills.calc_from_task(prompt)
            if not expr:
                expr = fills.run("calc_expression", {"task": prompt}, cfg, mock_llm, trace)

        trace.event("decision", turn=turns, action=action, confidence=confidence)
        actions.append(action)

        commentary = None
        stop_after = False
        if action == "search":
            if query in queries or (queries and _weak_query(query)):
                transcript.append("NOTE: the new query did not add a different angle; using what is already gathered.")
                commentary = "That covers the same ground I already searched, so I'll use those results."
                stop_after = True
            else:
                queries.append(query)
                out, ok, results = tools.run_tool(
                    "web_search",
                    query,
                    cfg,
                    trace,
                    mock_tools,
                    objective=prompt,
                    source_offset=source_count,
                )
                source_count += len(results)
                transcript.append(out)
                commentary = _search_commentary(query, ok, len(results))
        elif action == "fetch":
            if not url:
                transcript.append("NOTE: fetch chosen but no readable unfetched URL was found in the transcript.")
                commentary = "I couldn't find a page to read."
                stop_after = True
            elif url in fetched:
                transcript.append(f"NOTE: {url} was already fetched.")
                commentary = "I already read that page."
                stop_after = True
            else:
                fetched.append(url)
                out, ok, _sources = tools.run_tool("fetch_url", url, cfg, trace, mock_tools)
                transcript.append(out)
                commentary = _fetch_commentary(url, ok, len(out))
        elif action == "calc":
            if not expr:
                transcript.append("NOTE: calc chosen but no valid arithmetic expression could be formed from the task.")
                commentary = "I couldn't form an arithmetic expression for that."
                stop_after = True
            elif expr in calculated:
                transcript.append(f"NOTE: expression '{expr}' was already calculated.")
                commentary = "I already calculated that."
                stop_after = True
            else:
                calculated.append(expr)
                out, ok, _sources = tools.run_tool("calculator", expr, cfg, trace, mock_tools)
                transcript.append(out)
                commentary = _calc_commentary(out, ok)
        elif action == "read_skill":
            if not skill or skill not in skills:
                transcript.append("NOTE: read_skill chosen but no valid unloaded skill was selected.")
                commentary = "I couldn't load that skill."
                stop_after = True
            elif skill in loaded:
                transcript.append(f"NOTE: skill '{skill}' is already loaded.")
                commentary = "That skill is already loaded."
                stop_after = True
            else:
                loaded.append(skill)
                transcript.append(f"SKILL {skill} INSTRUCTIONS:\n{skills[skill]['body'][: cfg.obs_max_chars]}")
                commentary = f"I loaded the {skill} guide."
                trace.event("skill", name=skill)
        elif action == "finish":
            finished = True
            trace.event("finish", turn=turns)
            break

        if commentary:
            says.append(commentary)
            trace.event("commentary", turn=turns, text=commentary)

        if stop_after:
            finished = True
            break

        if len(transcript) >= 3 and all(o.startswith(("NOTE:", "TOOL ERROR:")) for o in transcript[-3:]):
            transcript.append("NOTE: several consecutive turns added no new information; finishing with what is available.")
            finished = True
            break

        if sum(len(o) for o in transcript) > cfg.transcript_budget:
            transcript = _compact_transcript(prompt, transcript, cfg, mock_llm, trace)

    if not finished:
        transcript.append(f"NOTE: reached the max of {cfg.max_turns} turns; finishing with what was gathered.")

    trace.event("answer_start")
    text = answer_mod.compose(prompt, transcript, cfg, trace, skills, mock_llm)
    _end(trace, turns)
    summary = {
        "mode": "agentic",
        "turns": turns,
        "actions": actions,
        "queries": queries,
        "skills": loaded,
        "says": says,
        **_cost_fields(trace),
    }
    return text, summary
