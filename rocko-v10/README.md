# Rocko v10 — Claude Agent SDK + Mistral Small 4

A full Claude-style tool loop in a new runner folder:

```
prompt box ──▶ d1.2 mode gate (TS kernel) ──▶ direct Mistral answer
                                      └────▶ Claude Agent SDK loop (this folder)
                                               │ Mistral Small 4 is the model
                                               │ web_search / fetch_url / calculator
                                               │ streamed text, tool calls, results
                                               └──▶ final Markdown answer
```

## Why the proxy exists

The Claude Agent SDK drives Claude Code, which speaks the Anthropic Messages API.
Mistral Small 4 speaks the OpenAI chat-completions API. `proxy.mjs` is a local
Anthropic Messages → Mistral chat-completions translator (streaming included,
including `tool_use` / `tool_result` blocks). It lets the SDK's real agent loop
run on Mistral Small 4 without changing the SDK.

## Files

- `rocko.mjs` — SDK runner. Starts the proxy, defines the in-process MCP tools,
  runs `query()`, and emits the same JSONL event protocol the server already
  understands (`commentary`, `tool_start`, `tool`, `content_delta`, `result`).
- `proxy.mjs` — Anthropic Messages → Mistral chat completions bridge.
- `tools.mjs` — `web_search` (Parallel → Brave → Tavily → DuckDuckGo),
  `fetch_url` and a safe arithmetic evaluator. Emits live tool events;
  consecutive search/read calls stay in one CoT group.

## Run

The runner is spawned per turn by `server/lib/rocko/v10/kernel.ts`:

```bash
node rocko-v10/rocko.mjs --json --prompt "What is the latest stable Node.js version?"
```

It needs `MISTRAL_API_KEY` (and optionally `PARALLEL_API_KEY`,
`ROCKO_BRAVE_API_KEY`, `ROCKO_TAVILY_API_KEY`).

## Wiring

`ROCKO_PIPELINE=v10` selects it (and v10 is the default). The TS kernel runs a
d1.2 usefulness/mode decision first:

- direct → Mistral Small 4 writes and streams the answer
- agentic → the Claude Agent SDK loop runs with the MCP tools

The chat UI renders the SDK's turns Claude-style: collapsed CoT groups, visible
assistant commentary in the answer area, live tool rows with `⎿` results, then
the final answer. The final answer streams live as it is generated; the client
promotes that live block into the final content when the assistant turn ends.
User typos are corrected with the shared typo protocol and a system instruction.

## Env

| Variable | Default | Notes |
|---|---|---|
| `ROCKO_V10_MODEL` | `mistral-small-2603` | Mistral Small 4 |
| `ROCKO_V10_MAX_TURNS` | `10` | SDK agent turns |
| `ROCKO_V10_SEARCH_BUDGET` | `3` | Searches per turn |
| `ROCKO_V10_FETCH_BUDGET` | `3` | Page reads per turn |
| `ROCKO_V10_ROUTE_TIMEOUT_MS` | `240000` | Whole-turn deadline |
| `ROCKO_V10_HISTORY_CHARS` | `6000` | Prior-turn prompt budget |
| `ROCKO_V10_DIR` | `rocko-v10` | Runner folder |
| `ROCKO_V10_RUNNER` | `<dir>/rocko.mjs` | Runner entrypoint (tests) |
| `ROCKO_V10_MODE` | unset | Force `direct`/`agentic` (skips d1) |
| `ROCKO_V10_DEBUG` | unset | Proxy/SDK debug logs on stderr |

The SDK is pinned to `0.3.328` (native CLI binary). The app keeps its zod 3
install; the runner imports the `zod4` alias for SDK tool schemas, so the two
zod versions never collide.
