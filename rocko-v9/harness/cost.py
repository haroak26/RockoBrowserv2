class Ledger:
    def __init__(self):
        self.entries = []

    def add(self, kind, usd=0.0, input_tokens=0, output_tokens=0, model=""):
        self.entries.append(
            {
                "kind": kind,
                "usd": float(usd),
                "input_tokens": int(input_tokens or 0),
                "output_tokens": int(output_tokens or 0),
                "model": model,
            }
        )

    def total(self):
        return sum(e["usd"] for e in self.entries)

    def by_kind(self):
        out = {}
        for e in self.entries:
            out[e["kind"]] = out.get(e["kind"], 0.0) + e["usd"]
        return out

    def tokens(self):
        return (
            sum(e["input_tokens"] for e in self.entries),
            sum(e["output_tokens"] for e in self.entries),
        )

    def report(self):
        breakdown = self.by_kind()
        order = ("decision", "fill", "answer", "search")
        parts = [f"{k} ${breakdown[k]:.5f}" for k in order if k in breakdown]
        tin, tout = self.tokens()
        if tin or tout:
            parts.append(f"{tin} in / {tout} out tokens")
        if not parts:
            return f"${self.total():.5f}"
        return f"${self.total():.5f} (" + ", ".join(parts) + ")"
