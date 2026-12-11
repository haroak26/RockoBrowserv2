import json
import time
import urllib.error
import urllib.request

from .config import Config


class DecisionError(Exception):
    pass


def fmt_probs(answer, top=3):
    probs = answer.get("probabilities")
    if not isinstance(probs, dict):
        return "no distribution"
    items = sorted(probs.items(), key=lambda kv: float(kv[1] or 0), reverse=True)[:top]
    parts = [f"{name} {float(p):.0%}" for name, p in items if float(p or 0) >= 0.005]
    return ", ".join(parts) if parts else "no distribution"


def ask(state, questions, cfg, mock=None, trace=None, retries=None):
    if mock is not None:
        return mock(state, questions)
    attempts = cfg.decision_retries if retries is None else retries
    url = cfg.decision_base.rstrip("/") + "/decisions/v1/systemone"
    body = {"model": cfg.decision_model, "state": state, "questions": questions}
    headers = {"Content-Type": "application/json"}
    if cfg.decision_key:
        headers["Authorization"] = "Bearer " + cfg.decision_key
    payload = json.dumps(body).encode("utf-8")
    last = "unknown error"
    for attempt in range(attempts + 1):
        started = time.time()
        try:
            req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=cfg.decision_timeout) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
            answers = data.get("answers")
            if not isinstance(answers, dict):
                raise ValueError("no answers in response")
            if trace is not None:
                usage = data.get("usage") or {}
                usd = usage.get("cost")
                if not isinstance(usd, (int, float)):
                    usd = usage.get("input_tokens", 0) * cfg.decision_price_in / 1_000_000
                trace.event(
                    "decision_call",
                    tokens=usage.get("input_tokens", 0),
                    questions=list(questions),
                    ms=round((time.time() - started) * 1000),
                )
                trace.ledger.add(
                    "decision",
                    usd=usd,
                    input_tokens=usage.get("input_tokens", 0),
                    model=cfg.decision_model,
                )
            return answers
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", errors="replace")[:300]
            except Exception:
                pass
            last = f"HTTP {e.code} from {url}: {detail}"
        except (urllib.error.URLError, ValueError) as e:
            last = f"{type(e).__name__}: {e}"
        if attempt < attempts:
            time.sleep(0.4 + attempt * 0.4)
    raise DecisionError(f"decision call failed ({cfg.decision_model}): {last}")
