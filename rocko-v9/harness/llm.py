import json
import re
import time
import urllib.error
import urllib.request

from .config import Config


class RockoError(Exception):
    pass


_ENDPOINT_ROLE = {
    "fill": "fill",
    "answer": "answer",
    "clarify": "answer",
}


def _role_endpoint(role, cfg):
    if role == "decision":
        return cfg.decision_base, cfg.decision_key, cfg.decision_model
    if role == "answer":
        return cfg.answer_base, cfg.answer_key, cfg.answer_model
    return cfg.fill_base, cfg.fill_key, cfg.fill_model


def extract_json(text):
    s = (text or "").strip()
    if s.startswith("```"):
        s = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", s)
        s = re.sub(r"\s*```\s*$", "", s)
    try:
        return json.loads(s)
    except (json.JSONDecodeError, ValueError):
        pass
    decoder = json.JSONDecoder()
    for i, ch in enumerate(s):
        if ch in "{[":
            try:
                obj, _ = decoder.raw_decode(s[i:])
                return obj
            except (json.JSONDecodeError, ValueError):
                continue
    raise RockoError("no JSON object found in model output")


def _stream_completion(url, headers, payload, timeout, on_delta, on_usage):
    req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    pieces = []
    usage = {}
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        for raw in resp:
            line = raw.decode("utf-8", errors="replace").strip()
            if not line or line.startswith(":") or not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                break
            try:
                chunk = json.loads(data)
            except json.JSONDecodeError:
                continue
            if isinstance(chunk.get("usage"), dict):
                usage = chunk["usage"]
            for choice in chunk.get("choices") or []:
                delta = choice.get("delta") or {}
                piece = delta.get("content")
                if not isinstance(piece, str) or not piece:
                    continue
                pieces.append(piece)
                on_delta(piece)
    if usage and on_usage is not None:
        try:
            on_usage(usage)
        except Exception:
            pass
    return "".join(pieces)


def chat(
    base,
    key,
    model,
    messages,
    temperature=0.0,
    max_tokens=1024,
    json_mode=False,
    timeout=90,
    retries=2,
    thinking=None,
    on_usage=None,
    on_delta=None,
):
    url = base.rstrip("/") + "/chat/completions"
    stream = on_delta is not None
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    body = {"model": model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    include_stream_usage = stream
    use_thinking = thinking is not None
    last = "unknown error"
    attempt = 0
    while attempt <= retries:
        if use_thinking:
            # LFM3 is a hybrid-reasoning model. Constrained fill jobs answer
            # instantly with thinking disabled; leaving it on burns the token
            # budget on hidden reasoning and turns a one-line fill into ~20s.
            body["chat_template_kwargs"] = {"enable_thinking": bool(thinking)}
        else:
            body.pop("chat_template_kwargs", None)
        if stream:
            body["stream"] = True
            headers["Accept"] = "text/event-stream"
            if include_stream_usage:
                body["stream_options"] = {"include_usage": True}
            else:
                body.pop("stream_options", None)
        payload = json.dumps(body).encode("utf-8")
        emitted = False
        try:
            if stream:
                def emit(piece):
                    nonlocal emitted
                    emitted = True
                    on_delta(piece)

                content = _stream_completion(url, headers, payload, timeout, emit, on_usage)
                if not content.strip():
                    raise ValueError("empty completion (stream)")
                return content
            req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
            content = data["choices"][0]["message"]["content"]
            if not isinstance(content, str):
                content = ""
            if on_usage is not None:
                try:
                    on_usage(data.get("usage") or {})
                except Exception:
                    pass
            if not content.strip():
                finish = data["choices"][0].get("finish_reason", "unknown")
                raise ValueError(f"empty completion (finish_reason={finish})")
            return content
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", errors="replace")[:300]
            except Exception:
                pass
            last = f"HTTP {e.code} from {url}: {detail}"
            if stream and emitted:
                raise RockoError(f"model stream failed after partial output ({model}): {last}")
            if use_thinking and e.code in (400, 422):
                use_thinking = False
                continue
            if stream and include_stream_usage and e.code in (400, 422):
                include_stream_usage = False
                continue
        except (urllib.error.URLError, KeyError, IndexError, TypeError, ValueError) as e:
            last = f"{type(e).__name__}: {e}"
            if stream and emitted:
                raise RockoError(f"model stream failed after partial output ({model}): {last}")
        if attempt < retries:
            time.sleep(1.0 + attempt)
        attempt += 1
    raise RockoError(f"model call failed ({model} at {base}): {last}")


def ask(
    tag,
    system,
    user,
    cfg,
    mock=None,
    temperature=0.0,
    max_tokens=2048,
    raw=False,
    timeout=90,
    retries=2,
    thinking=None,
    on_usage=None,
    on_delta=None,
):
    if mock is not None:
        return mock(tag, system, user)
    base, key, model = _role_endpoint(_ENDPOINT_ROLE[tag], cfg)
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": user},
    ]
    return chat(
        base,
        key,
        model,
        messages,
        temperature=temperature,
        max_tokens=max_tokens,
        json_mode=not raw,
        timeout=timeout,
        retries=retries,
        thinking=thinking,
        on_usage=on_usage,
        on_delta=on_delta,
    )


def ask_json(tag, system, user, cfg, mock=None, temperature=0.0, max_tokens=2048, validate=None, tries=2):
    last_error = None
    for _ in range(tries):
        text = ask(tag, system, user, cfg, mock=mock, temperature=temperature, max_tokens=max_tokens)
        try:
            obj = extract_json(text)
        except RockoError as e:
            last_error = e
            continue
        if validate is not None and not validate(obj):
            last_error = RockoError(f"validation failed for {tag} output")
            continue
        return obj
    raise last_error if last_error is not None else RockoError(f"{tag} call failed")
