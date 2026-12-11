import ast
import json
import operator as op
import re
import urllib.parse
import urllib.request
from html.parser import HTMLParser

from .config import Config


class _PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def strip_html(html):
    parser = _PageText()
    try:
        parser.feed(html)
        parser.close()
    except Exception:
        pass
    return re.sub(r"\s+", " ", " ".join(parser.parts)).strip()


class _DdgResults(HTMLParser):
    def __init__(self):
        super().__init__()
        self.results = []
        self.current = None
        self.capture = None

    def handle_starttag(self, tag, attrs):
        classes = dict(attrs).get("class", "")
        if "result__a" in classes:
            if self.current is not None:
                self.results.append(self.current)
            self.current = {"url": _ddg_decode(dict(attrs).get("href", "")), "title": ""}
            self.capture = "title"
        elif "result__snippet" in classes and self.current is not None:
            self.capture = "snippet"

    def handle_endtag(self, tag):
        if self.capture == "title" and tag == "a":
            self.capture = None
        elif self.capture == "snippet" and tag == "a":
            self.capture = None

    def handle_data(self, data):
        if self.current is None or self.capture is None:
            return
        self.current[self.capture] = (self.current.get(self.capture, "") + " " + data).strip()

    def flush(self):
        if self.current is not None:
            self.results.append(self.current)
            self.current = None


class _DdgLiteResults(HTMLParser):
    def __init__(self):
        super().__init__()
        self.results = []
        self.current = None
        self.capture = None

    def handle_starttag(self, tag, attrs):
        classes = dict(attrs).get("class", "")
        if tag == "a" and "result-link" in classes:
            if self.current is not None:
                self.results.append(self.current)
            self.current = {"url": _ddg_decode(dict(attrs).get("href", "")), "title": ""}
            self.capture = "title"
        elif tag == "td" and "result-snippet" in classes and self.current is not None:
            self.capture = "snippet"

    def handle_endtag(self, tag):
        if self.capture == "title" and tag == "a":
            self.capture = None
        elif self.capture == "snippet" and tag == "td":
            self.capture = None

    def handle_data(self, data):
        if self.current is None or self.capture is None:
            return
        self.current[self.capture] = (self.current.get(self.capture, "") + " " + data).strip()

    def flush(self):
        if self.current is not None:
            self.results.append(self.current)
            self.current = None


def _ddg_decode(href):
    if href.startswith("//duckduckgo.com/l/") or href.startswith("/l/"):
        query = urllib.parse.urlparse(href).query
        target = urllib.parse.parse_qs(query).get("uddg", [""])[0]
        return urllib.parse.unquote(target)
    if href.startswith("http"):
        return href
    return ""


def _dedupe_cap(results, cfg):
    seen = set()
    out = []
    for r in results:
        url = r.get("url", "")
        if not url or url in seen:
            continue
        seen.add(url)
        out.append({"title": r.get("title", ""), "url": url, "snippet": r.get("snippet", "")})
        if len(out) >= cfg.search_results:
            break
    return out


def _ddg_lite(query, cfg):
    data = urllib.parse.urlencode({"q": query}).encode("utf-8")
    req = urllib.request.Request(
        "https://lite.duckduckgo.com/lite/",
        data=data,
        headers={"User-Agent": "Mozilla/5.0 (compatible; rocko-v9/9.5)"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        html = resp.read().decode("utf-8", errors="replace")
    if "anomaly" in html.lower():
        raise RuntimeError("duckduckgo lite anomaly page")
    parser = _DdgLiteResults()
    parser.feed(html)
    parser.close()
    parser.flush()
    return _dedupe_cap(parser.results, cfg)


def _ddg(query, cfg):
    data = urllib.parse.urlencode({"q": query}).encode("utf-8")
    req = urllib.request.Request(
        "https://html.duckduckgo.com/html/",
        data=data,
        headers={"User-Agent": "Mozilla/5.0 (compatible; rocko-v9/9.5)"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        html = resp.read().decode("utf-8", errors="replace")
    if "anomaly" in html.lower():
        raise RuntimeError("duckduckgo html anomaly page")
    parser = _DdgResults()
    parser.feed(html)
    parser.close()
    parser.flush()
    return _dedupe_cap(parser.results, cfg)


def _brave(query, cfg):
    url = "https://api.search.brave.com/res/v1/web/search?q=" + urllib.parse.quote(query)
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "X-Subscription-Token": cfg.brave_key,
        },
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))
    out = []
    for r in data.get("web", {}).get("results", []):
        out.append({"title": r.get("title", ""), "url": r.get("url", ""), "snippet": r.get("description", "")})
        if len(out) >= cfg.search_results:
            break
    return out


def _tavily(query, cfg):
    payload = json.dumps({"query": query, "max_results": cfg.search_results, "api_key": cfg.tavily_key}).encode()
    req = urllib.request.Request(
        "https://api.tavily.com/search",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))
    out = []
    for r in data.get("results", []):
        out.append({"title": r.get("title", ""), "url": r.get("url", ""), "snippet": r.get("content", "")})
        if len(out) >= cfg.search_results:
            break
    return out


def _parallel(query, cfg, objective):
    body = {
        "objective": objective or f"Find information needed to answer: {query}",
        "search_queries": [query],
        "mode": "fast",
        "max_chars_total": 6000,
        "advanced_settings": {"max_results": cfg.search_results},
    }
    req = urllib.request.Request(
        "https://api.parallel.ai/v1/search",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-api-key": cfg.parallel_key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))
    out = []
    for r in data.get("results", []):
        snippet = " ".join(r.get("excerpts") or [])
        out.append({"title": r.get("title", ""), "url": r.get("url", ""), "snippet": snippet})
        if len(out) >= cfg.search_results:
            break
    return out


def web_search(query, cfg, objective=""):
    providers = []
    if cfg.parallel_key:
        providers.append(("parallel", lambda q, c: _parallel(q, c, objective)))
    if cfg.brave_key:
        providers.append(("brave", _brave))
    if cfg.tavily_key:
        providers.append(("tavily", _tavily))
    providers.append(("duckduckgo-lite", _ddg_lite))
    providers.append(("duckduckgo-html", _ddg))
    errors = []
    for name, fn in providers:
        try:
            results = fn(query, cfg)
            if results:
                return results, name
            errors.append(f"{name}: no results")
        except Exception as e:
            errors.append(f"{name}: {type(e).__name__}: {e}")
    if errors and all("no results" not in e for e in errors):
        raise RuntimeError("all search providers failed: " + "; ".join(errors[:3]))
    return [], ""


def format_results(query, results, offset=0):
    if not results:
        return f'SEARCH RESULTS for "{query}": none found.'
    lines = [f'SEARCH RESULTS for "{query}":']
    for i, r in enumerate(results, 1):
        title = r.get("title") or r.get("url") or "untitled"
        lines.append(
            f"{offset + i}. {title}\n   {r.get('url', '')}\n   {str(r.get('snippet', ''))[:300]}"
        )
    return "\n".join(lines)


def fetch_url(url, cfg):
    if not url.startswith(("http://", "https://")):
        raise ValueError("url must start with http:// or https://")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; rocko-v9/9.5)"})
    with urllib.request.urlopen(req, timeout=12) as resp:
        ctype = resp.headers.get("Content-Type", "")
        raw = resp.read(cfg.obs_max_chars * 8).decode("utf-8", errors="replace")
    text = strip_html(raw) if "html" in ctype.lower() else raw
    text = re.sub(r"[ \t]+", " ", text).strip()
    if not text:
        raise ValueError("empty page")
    return f"PAGE CONTENT from {url} (truncated):\n{text[: cfg.obs_max_chars]}"


_BIN_OPS = {
    ast.Add: op.add,
    ast.Sub: op.sub,
    ast.Mult: op.mul,
    ast.Div: op.truediv,
    ast.FloorDiv: op.floordiv,
    ast.Mod: op.mod,
    ast.Pow: op.pow,
}
_UNARY_OPS = {ast.UAdd: op.pos, ast.USub: op.neg}


def calculator(expression):
    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _BIN_OPS:
            if isinstance(node.op, ast.Pow):
                right = ev(node.right)
                if abs(right) > 64:
                    raise ValueError("exponent too large")
                return op.pow(ev(node.left), right)
            return _BIN_OPS[type(node.op)](ev(node.left), ev(node.right))
        if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY_OPS:
            return _UNARY_OPS[type(node.op)](ev(node.operand))
        raise ValueError(f"unsupported syntax: {type(node).__name__}")

    return ev(ast.parse(expression, mode="eval"))


TOOLS = {
    "web_search": "Run a web search. Give search_request: what you need to find, one short sentence.",
    "fetch_url": "Read one web page. Give url from an earlier search result.",
    "calculator": "Evaluate exact arithmetic. Give expression using + - * / // % ** and parentheses.",
}


def run_tool(name, arg, cfg, trace=None, mock=None, objective="", source_offset=0):
    ok = True
    sources = []
    if trace is not None:
        # Announce the action before the network call so the client can show
        # a live search/read row while the tool is still running.
        trace.event("tool_start", name=name, arg=str(arg)[:150])
    if mock is not None and name in mock:
        try:
            out = str(mock[name](arg, cfg))
        except Exception as e:
            out, ok = f"TOOL ERROR: {type(e).__name__}: {e}", False
    else:
        try:
            if name == "web_search":
                results, provider = web_search(arg, cfg, objective)
                if provider == "parallel" and trace is not None:
                    trace.ledger.add("search", usd=cfg.search_price, model=provider)
                out = format_results(arg, results, source_offset)
                sources = [
                    {
                        "title": r.get("title") or r.get("url", ""),
                        "url": r.get("url", ""),
                        "excerpt": str(r.get("snippet", ""))[:280],
                    }
                    for r in results
                    if r.get("url")
                ]
            elif name == "fetch_url":
                out = fetch_url(arg, cfg)
            elif name == "calculator":
                out = f"CALCULATOR: {arg} = {calculator(arg)}"
            else:
                out, ok = f"TOOL ERROR: unknown tool '{name}'", False
        except Exception as e:
            out, ok = f"TOOL ERROR: {type(e).__name__}: {e}", False
    out = out[: cfg.obs_max_chars]
    if trace is not None:
        trace.event(
            "tool",
            name=name,
            ok=ok,
            chars=len(out),
            arg=str(arg)[:150],
            preview=out[:180],
            sources=sources,
        )
    return out, ok, sources
