#!/usr/bin/env python3
import argparse
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from harness import agent, config
from harness.llm import RockoError
from harness import skills as skills_mod
from harness import trace as trace_mod

BANNER = """Rocko v9.5 — simple agentic harness
models: d1.2 decides, lfm3-1.7b fills, mistral-small-2603 writes
commands: /skills, /new, /exit"""


def run_once(prompt, cfg, skills, machine=False):
    trace = trace_mod.Trace(cfg.runs_dir, echo=not cfg.quiet, machine=machine)
    try:
        text, summary = agent.run(prompt, cfg, trace, skills)
        if machine:
            print(json.dumps({"kind": "result", "text": text, "summary": summary}, ensure_ascii=False), flush=True)
        return text, summary
    except Exception as e:
        message = str(e) if isinstance(e, RockoError) else f"{type(e).__name__}: {e}"
        if machine:
            print(json.dumps({"kind": "error", "message": message}, ensure_ascii=False), flush=True)
        else:
            trace.note(f"rocko error: {message}")
        return None, None
    finally:
        trace.close()


def print_answer(text, summary=None):
    print()
    print(text)
    print("\n" + "-" * 60)
    if summary and summary.get("cost_report"):
        print(f"cost to produce: {summary['cost_report']}")


def smoke(skills):
    print(f"smoke: {len(skills)} skills validated")
    cfg = config.load(env={})
    cfg.runs_dir = tempfile.mkdtemp(prefix="rocko-smoke-")

    turn_state = {"turn": 0}

    def mock_decisions(state_text, questions):
        if "useful" in questions:
            return {
                "useful": {"type": "noul", "noul": 0.97},
                "mode": {"type": "choice", "choice": "agentic", "probabilities": {"agentic": 0.91, "direct": 0.09}, "confidence": 0.91},
            }
        turn_state["turn"] += 1
        turn = turn_state["turn"]
        if turn == 1:
            return {
                "action": {"type": "choice", "choice": "search", "probabilities": {"search": 0.74, "read_skill": 0.14, "finish": 0.09, "fetch": 0.02, "calc": 0.01}, "confidence": 0.74},
                "skill": {"type": "choice", "choice": "researching-web", "probabilities": {"researching-web": 0.42, "fact-checking": 0.2}, "confidence": 0.4},
            }
        if turn == 2:
            return {
                "action": {"type": "choice", "choice": "read_skill", "probabilities": {"read_skill": 0.66, "search": 0.2, "finish": 0.1}, "confidence": 0.66},
                "skill": {"type": "choice", "choice": "researching-web", "probabilities": {"researching-web": 0.81, "citing-sources": 0.09, "fact-checking": 0.04}, "confidence": 0.81},
                "fetch_url": {"type": "text", "text": None, "found": 0},
            }
        return {
            "action": {"type": "choice", "choice": "finish", "probabilities": {"finish": 0.92, "search": 0.05}, "confidence": 0.92},
            "skill": {"type": "choice", "choice": "citing-sources", "probabilities": {"citing-sources": 0.5}, "confidence": 0.5},
        }

    def mock_llm(tag, system, user):
        if tag in ("answer", "clarify"):
            return "## Answer\nOffline smoke answer: the full pipeline ran."
        if tag != "fill":
            raise AssertionError(f"unexpected llm tag {tag}")
        if user.endswith("Query:"):
            return "small language model benchmarks 2026"
        if user.endswith("Expression:"):
            return "2 * 21"
        raise AssertionError(f"unexpected fill prompt ending: {user[-30:]}")

    def mock_web_search(arg, cfg):
        return f'SEARCH RESULTS for "{arg}":\n1. Bench — https://example.com/bench\n   Mock snippet about benchmarks.'

    def mock_fetch_url(arg, cfg):
        return f"PAGE CONTENT from {arg} (truncated):\nMock page body."

    def mock_calculator(arg, cfg):
        return f"CALCULATOR: {arg} = 42"

    mock_tools = {
        "web_search": mock_web_search,
        "fetch_url": mock_fetch_url,
        "calculator": mock_calculator,
    }

    trace = trace_mod.Trace(cfg.runs_dir, echo=True)
    try:
        text, summary = agent.run(
            "smoke test",
            cfg,
            trace,
            skills,
            mock_llm=mock_llm,
            mock_tools=mock_tools,
            mock_decisions=mock_decisions,
        )
    finally:
        trace.close()

    assert text and "smoke" in text.lower(), "answer missing or wrong"
    assert summary["actions"] == ["search", "read_skill", "finish"], f"unexpected actions: {summary['actions']}"
    assert summary["skills"] == ["researching-web"], f"unexpected skills: {summary['skills']}"
    assert summary["queries"], "no search query was filled"
    assert len(summary["says"]) == 2 and all(summary["says"]), f"unexpected commentary: {summary['says']}"
    assert summary.get("cost_report", "").startswith("$"), "cost report missing"
    print(f"smoke: mode={summary['mode']} turns={summary['turns']} actions={summary['actions']} skills={summary['skills']} cost={summary['cost_report']}")
    print("SMOKE OK — harness wiring verified offline")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(prog="rocko", description="Rocko v9 — simple agentic harness")
    parser.add_argument("--prompt", help="run one prompt and exit")
    parser.add_argument("--json", action="store_true", help="machine mode: emit trace events and the final answer as JSON lines on stdout")
    parser.add_argument("--smoke", action="store_true", help="offline wiring test with mocked models and tools")
    parser.add_argument("--skills", action="store_true", help="list the skill catalog and exit")
    parser.add_argument("--quiet", action="store_true", help="hide live step output")
    args = parser.parse_args(argv)

    here = os.path.dirname(os.path.abspath(__file__))
    try:
        skills = skills_mod.scan(os.path.join(here, "skills"))
    except skills_mod.SkillError as e:
        print(f"skill error: {e}", file=sys.stderr)
        return 2

    if args.skills:
        for name, skill in skills.items():
            print(f"{name}\n  {skill['description']}\n")
        return 0

    if args.smoke:
        try:
            return smoke(skills)
        except AssertionError as e:
            print(f"SMOKE FAILED: {e}", file=sys.stderr)
            return 1

    cfg = config.load()
    cfg.quiet = args.quiet
    machine = args.json

    if machine and not args.prompt:
        print("--json requires --prompt (machine mode serves one turn per process)", file=sys.stderr)
        return 2

    if not machine:
        print(BANNER)

    if args.prompt:
        text, summary = run_once(args.prompt, cfg, skills, machine=machine)
        if machine:
            return 0 if text is not None else 1
        if text is None:
            return 1
        print_answer(text, summary)
        return 0

    while True:
        try:
            prompt = input("\nrocko> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        if not prompt:
            continue
        if prompt == "/exit":
            return 0
        if prompt == "/skills":
            for name in skills:
                print(f"- {name}")
            continue
        if prompt == "/new":
            print("ready for a new task")
            continue
        text, summary = run_once(prompt, cfg, skills)
        if text is None:
            continue
        print_answer(text, summary)


if __name__ == "__main__":
    sys.exit(main())
