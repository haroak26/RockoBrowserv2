import datetime
import json
import os
import time

from . import cost


class Trace:
    def __init__(self, runs_dir, echo=True, machine=False):
        os.makedirs(runs_dir, exist_ok=True)
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        self.path = os.path.join(runs_dir, f"run-{stamp}.jsonl")
        self.echo = echo
        self.machine = machine
        self.t0 = time.time()
        self.ledger = cost.Ledger()
        self._file = open(self.path, "a", encoding="utf-8")

    def event(self, kind, **data):
        rec = {"t": round(time.time() - self.t0, 2), "kind": kind}
        rec.update(data)
        self._file.write(json.dumps(rec, ensure_ascii=False) + "\n")
        self._file.flush()
        if self.machine:
            print(json.dumps(rec, ensure_ascii=False), flush=True)
        elif self.echo:
            self._echo(kind, data)

    def note(self, msg):
        if self.machine:
            rec = {"t": round(time.time() - self.t0, 2), "kind": "note", "text": msg}
            print(json.dumps(rec, ensure_ascii=False), flush=True)
        elif self.echo:
            print(msg)

    def stream(self, text):
        """Forward answer-writer tokens to the server as they arrive.

        Machine mode only: the human CLI already shows the finished answer,
        and writing every token to the trace file would bloat the run log.
        """
        if not text or not self.machine:
            return
        print(
            json.dumps({"kind": "content_delta", "text": text}, ensure_ascii=False),
            flush=True,
        )

    def close(self):
        self._file.close()

    def _echo(self, kind, data):
        if kind == "run_start":
            print(f"rocko: {str(data.get('prompt', ''))[:70]}")
        elif kind == "triage":
            print(f"  gate: useful={data.get('useful')} ({data.get('p_useful')}) mode={data.get('mode')} [{data.get('p_mode', '')}]")
        elif kind == "deliberation":
            print(f"  [turn {data.get('turn')}] thinking: {str(data.get('text', ''))[:160]}")
        elif kind == "say":
            print(f"  rocko: {str(data.get('text', ''))[:160]}")
        elif kind == "decision":
            conf = data.get("confidence")
            conf = f" (confidence {conf:.2f})" if isinstance(conf, (int, float)) else ""
            print(f"  [turn {data.get('turn')}] action: {data.get('action')}{conf}")
        elif kind == "fill":
            tag = " (fallback)" if data.get("fallback") else ""
            print(f"  fill({data.get('task')}){tag}: {str(data.get('value', ''))[:90]}")
        elif kind == "tool":
            status = "ok" if data.get("ok") else "error"
            print(f"  tool {data.get('name')} {status} ({data.get('chars', 0)} chars)")
        elif kind == "skill":
            print(f"  skill loaded: {data.get('name')}")
        elif kind == "compact":
            print(f"  compacted transcript to {data.get('chars', 0)} chars")
        elif kind == "finish":
            print(f"  finish: {str(data.get('reason', ''))[:100]}")
        elif kind == "answer":
            print(f"  answer written ({data.get('chars', 0)} chars)")
        elif kind == "run_end":
            usd = data.get("usd", 0)
            print(f"  done in {data.get('seconds', 0)}s, {data.get('turns', 0)} turns, cost ${usd:.5f}, trace {self.path}")
