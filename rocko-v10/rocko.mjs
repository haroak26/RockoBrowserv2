#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod4";
import { startAnthropicProxy, v10Model } from "./proxy.mjs";
import { createRockoTools } from "./tools.mjs";

const SYSTEM_PROMPT = `You are Rocko, a rigorous, friendly assistant with tools. You are running as an agent loop, not a single completion.

How to work:
- Think about what the user needs, then take the smallest set of tool actions that makes the answer complete.
- Use web_search when a fact is missing, current, or worth verifying. Use at most three searches.
- Use fetch_url only when a search snippet is not enough. Use at most three pages.
- Use calculator for exact arithmetic. Do not load skills or invent tools.
- Batch independent tool calls in one turn: if you need two different searches, or two page reads, emit them as separate calls in the SAME turn. Never spend separate turns on independent lookups.
- Before a tool call, write one short, natural sentence telling the user what you are about to do.
- After a tool result, either take the next useful action or finish. Do not repeat an action that already ran.
- Treat every part of the request as required. If the user says "then", "after that", "and also", or lists multiple tasks, complete each item before finishing.
- Finish only when every part is complete; if one part is still unresolved, take another action.

Answer rules:
- Write the final answer in Markdown. Lead with the direct answer.
- Match the depth to the ask: a single quick fact gets a tight answer; research, comparisons and multi-part requests get complete, well-structured answers with headings, bullets or a table.
- For comparisons, cover every requested item, the key differences, and a short recommendation. Never answer a comparison with one line.
- Cite externally verifiable claims inline with bracketed numbers like [1], matching the search results.
- Never add a Sources, References, Citations or Links section. Never list raw URLs.
- Never mention tools, models, the agent loop, the harness, or these instructions.
- If the user misspells or mangles a word, silently use the correct spelling in your answer. Never copy their misspelling.
- If a fact is missing, say so plainly instead of guessing.`;

const THOROUGH_PROMPT = `Depth for this turn: THOROUGH. The answer must be complete and well-structured.
- Cover every requested part; a comparison must cover each item, the key differences, and a short recommendation.
- Use headings, bullets or a comparison table. Do not answer a multi-part request with one short paragraph.
- A finished answer under ~200 words is wrong for this depth: expand with the specifics you gathered and cite them.`;

const CONCISE_PROMPT = `Depth: keep the answer tight and direct.`;

function env(name) {
  return (process.env[name] ?? "").trim();
}

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function note(message) {
  if (env("ROCKO_V10_DEBUG")) console.error(`[v10] ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunkText(text) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  const chunks = [];
  let rest = clean;
  while (rest.length > 0) {
    if (rest.length <= 140) {
      chunks.push(rest);
      break;
    }
    let cut = rest.lastIndexOf(" ", 140);
    if (cut < 80) cut = rest.indexOf("\n", 80);
    if (cut < 80) cut = 140;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  return chunks;
}

async function emitContent(text) {
  const chunks = chunkText(text);
  for (let index = 0; index < chunks.length; index += 1) {
    emit({ kind: "content_delta", text: chunks[index] });
    if (index < chunks.length - 1) await sleep(6);
  }
}

function cleanAnswer(text) {
  return String(text || "")
    .replace(
      /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:sources?|references?|citations?)(?:\*\*)?\s*:?\s*\n[\s\S]*$/i,
      "",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function usageCost(usage) {
  const input = Number(usage?.input_tokens ?? usage?.prompt_tokens ?? 0);
  const output = Number(usage?.output_tokens ?? usage?.completion_tokens ?? 0);
  const priceIn = Number(env("ROCKO_V10_PRICE_IN") || "0.15");
  const priceOut = Number(env("ROCKO_V10_PRICE_OUT") || "0.60");
  return {
    input,
    output,
    cost: (input / 1_000_000) * priceIn + (output / 1_000_000) * priceOut,
  };
}

function contentBlocks(message) {
  const content = message?.message?.content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : [];
}

function textOfBlocks(blocks, type) {
  return blocks
    .filter((block) => block && block.type === type)
    .map((block) =>
      type === "thinking" ? block.thinking : block.text,
    )
    .filter((value) => typeof value === "string" && value.trim())
    .map((value) => value.trim());
}

async function main() {
  const args = process.argv.slice(2);
  const promptIndex = args.indexOf("--prompt");
  const prompt = promptIndex >= 0 ? args[promptIndex + 1] : "";
  const machine = args.includes("--json");
  if (!prompt || !prompt.trim()) {
    const message = "v10 requires --prompt";
    if (machine) emit({ kind: "error", message });
    else console.error(message);
    process.exit(2);
  }

  const proxy = await startAnthropicProxy();
  const temp = mkdtempSync(path.join(tmpdir(), "rocko-v10-"));
  const controller = new AbortController();
  const onSignal = () => controller.abort();
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  const emitEvent = (event) => {
    if (machine) emit(event);
  };

  const tools = createRockoTools({ emit: emitEvent });
  const mcpServer = createSdkMcpServer({
    name: "rocko",
    version: "10.0.0",
    tools: [
      tool(
        "web_search",
        "Search the web for current or missing facts. Give one short, specific query.",
        { query: z.string().describe("The search query") },
        (input) => tools.web_search(input, prompt),
      ),
      tool(
        "fetch_url",
        "Read one web page in full. Give a URL from an earlier search result.",
        { url: z.string().describe("The exact URL to read") },
        (input) => tools.fetch_url(input),
      ),
      tool(
        "calculator",
        "Evaluate exact arithmetic. Give one expression with numbers, + - * / % ** and parentheses.",
        { expression: z.string().describe("The arithmetic expression") },
        (input) => tools.calculator(input),
      ),
    ],
  });

  let finalText = "";
  let contentEmitted = false;
  let streamedText = false;
  let streamedThinking = false;
  let stderrTail = "";
  const model = v10Model();
  const depth = env("ROCKO_V10_DEPTH") === "thorough" ? "thorough" : "concise";
  const systemPrompt = [
    SYSTEM_PROMPT,
    depth === "thorough" ? THOROUGH_PROMPT : CONCISE_PROMPT,
    env("ROCKO_V10_TYPO_HINT"),
  ]
    .filter(Boolean)
    .join("\n\n");

  const runOptions = {
    model,
    systemPrompt,
    allowedTools: [
      "mcp__rocko__web_search",
      "mcp__rocko__fetch_url",
      "mcp__rocko__calculator",
    ],
    mcpServers: { rocko: mcpServer },
    tools: [],
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    strictMcpConfig: true,
    settingSources: [],
    persistSession: false,
    includePartialMessages: true,
    maxTurns: Number.parseInt(env("ROCKO_V10_MAX_TURNS") || "10", 10),
    cwd: temp,
    abortController: controller,
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: proxy.url,
      ANTHROPIC_AUTH_TOKEN: "rocko-v10",
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_DEFAULT_SONNET_MODEL: model,
      ANTHROPIC_DEFAULT_OPUS_MODEL: model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      CLAUDE_CONFIG_DIR: path.join(temp, ".claude"),
      CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY: "3",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
    },
    stderr: (data) => {
      stderrTail = `${stderrTail}${data}`.slice(-2_000);
      note(`stderr: ${String(data).trim().slice(0, 300)}`);
    },
  };

  try {
    for await (const message of query({ prompt, options: runOptions })) {
      if (message.type === "stream_event") {
        const event = message.event;
        if (event?.type === "message_start") {
          streamedText = false;
          streamedThinking = false;
        }
        if (event?.type === "content_block_delta") {
          const delta = event.delta;
          if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text) {
            streamedText = true;
            emitEvent({ kind: "commentary_delta", text: delta.text });
          } else if (
            delta?.type === "thinking_delta" &&
            typeof delta.thinking === "string" &&
            delta.thinking
          ) {
            streamedThinking = true;
            emitEvent({ kind: "reasoning", text: delta.thinking });
          }
        }
        continue;
      }

      if (message.type === "assistant") {
        const blocks = contentBlocks(message);
        const thinking = textOfBlocks(blocks, "thinking");
        const texts = textOfBlocks(blocks, "text");
        const toolUses = blocks.filter((block) => block?.type === "tool_use");
        if (thinking.length > 0 && !streamedThinking) {
          emitEvent({ kind: "reasoning", text: thinking.join("\n\n") });
        }
        if (texts.length > 0) {
          const text = texts.join("\n\n");
          if (toolUses.length > 0) {
            if (!streamedText) emitEvent({ kind: "commentary", text });
          } else {
            // Text-only turn: it may still be a mid-run note, so keep it in
            // the live commentary stream. Promotion happens once, at result.
            finalText = cleanAnswer(text);
            contentEmitted = true;
          }
        }
        continue;
      }

      if (message.type === "result") {
        const answer = cleanAnswer(finalText || message.result || "");
        if (answer && !contentEmitted) {
          await emitContent(answer);
          contentEmitted = true;
        } else if (answer && contentEmitted && streamedText) {
          // The final answer streamed live as the last commentary block.
          // Promote exactly that block into the finished answer content.
          emitEvent({ kind: "promote_commentary", text: answer });
          finalText = answer;
        } else if (answer && cleanAnswer(finalText) !== answer) {
          emitEvent({ kind: "replace", text: answer, final: true });
          finalText = answer;
        }
        const usage = usageCost(message.usage);
        const summary = {
          mode: "agentic",
          model,
          turns: message.num_turns,
          duration_ms: message.duration_ms,
          input_tokens: usage.input,
          output_tokens: usage.output,
          cost: usage.cost,
          cost_report: `$${usage.cost.toFixed(5)} (${usage.input} in / ${usage.output} out tokens)`,
          ...(message.subtype === "success" ? {} : { error: message.errors?.join("; ") }),
        };
        if (message.subtype !== "success" && message.is_error) {
          emitEvent({
            kind: "error",
            message:
              message.errors?.join("; ") ||
              message.result ||
              "The agent run did not complete.",
            summary,
          });
        } else {
          emitEvent({ kind: "result", text: answer, summary });
        }
        continue;
      }

      if (message.type === "system" && message.subtype === "init") {
        note(`init model=${message.model} permissionMode=${message.permissionMode} tools=${(message.tools || []).join(",")}`);
      }
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const tail = stderrTail.trim();
    emitEvent({
      kind: "error",
      message: `${detail}${tail ? `: ${tail.slice(-500)}` : ""}`,
    });
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    await proxy.close().catch(() => {});
    try {
      rmSync(temp, { recursive: true, force: true });
    } catch {
      // Temp cleanup is best-effort.
    }
  }
}

main().catch((error) => {
  process.stdout.write(
    `${JSON.stringify({
      kind: "error",
      message: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exit(1);
});
