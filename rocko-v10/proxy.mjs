import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const DEFAULT_MISTRAL_BASE = "https://api.eu.mistral.ai";
const DEFAULT_MODEL = "mistral-small-2603";

function env(name) {
  return (process.env[name] ?? "").trim();
}

function debug(message) {
  if (env("ROCKO_V10_DEBUG")) console.error(`[v10 proxy] ${message}`);
}

function mistralConfig() {
  const apiKey = env("MISTRAL_API_KEY");
  if (!apiKey) return null;
  const baseUrl = (env("MISTRAL_BASE_URL") || DEFAULT_MISTRAL_BASE).replace(/\/+$/, "");
  return { apiKey, baseUrl };
}

export function v10Model() {
  return env("ROCKO_V10_MODEL") || DEFAULT_MODEL;
}

function number(value, fallback = 0) {
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function textFromContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : String(content);
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block.type === "image") parts.push("[image omitted]");
    else if (typeof block.content === "string") parts.push(block.content);
  }
  return parts.join("\n");
}

function systemText(system) {
  if (typeof system === "string") return system;
  if (Array.isArray(system)) {
    return system
      .map((block) =>
        block && typeof block === "object" && typeof block.text === "string"
          ? block.text
          : "",
      )
      .filter(Boolean)
      .join("\n\n");
  }
  return "";
}

function estimateTokens(value) {
  try {
    return Math.max(1, Math.ceil(JSON.stringify(value).length / 4));
  } catch {
    return 1;
  }
}

function parseToolInput(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : { value: parsed };
  } catch {
    return {};
  }
}

function convertTools(tools) {
  if (!Array.isArray(tools)) return [];
  return tools
    .filter((tool) => tool && typeof tool === "object" && typeof tool.name === "string")
    .map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description:
          typeof tool.description === "string" ? tool.description : "",
        parameters:
          tool.input_schema && typeof tool.input_schema === "object"
            ? tool.input_schema
            : { type: "object", properties: {} },
      },
    }));
}

function convertToolChoice(choice) {
  if (!choice || typeof choice !== "object") return undefined;
  if (choice.type === "auto") return "auto";
  if (choice.type === "any") return "required";
  if (choice.type === "none") return "none";
  if (choice.type === "tool" && typeof choice.name === "string") {
    return { type: "function", function: { name: choice.name } };
  }
  return undefined;
}

function convertMessages(messages) {
  const out = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== "object") continue;
    const role = message.role === "assistant" ? "assistant" : "user";
    const blocks =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : Array.isArray(message.content)
          ? message.content
          : [];

    if (role === "assistant") {
      const texts = [];
      const toolCalls = [];
      for (const block of blocks) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && typeof block.text === "string") {
          if (block.text.trim()) texts.push(block.text);
        } else if (block.type === "tool_use") {
          toolCalls.push({
            id: typeof block.id === "string" && block.id ? block.id : `toolu_${randomUUID()}`,
            type: "function",
            function: {
              name: typeof block.name === "string" ? block.name : "tool",
              arguments: JSON.stringify(block.input ?? {}),
            },
          });
        }
      }
      const entry = { role: "assistant", content: texts.join("\n") || null };
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      if (entry.content || toolCalls.length > 0) out.push(entry);
      continue;
    }

    const texts = [];
    for (const block of blocks) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "tool_result") {
        const body = textFromContent(block.content);
        out.push({
          role: "tool",
          tool_call_id:
            typeof block.tool_use_id === "string" ? block.tool_use_id : "",
          content: block.is_error ? `[tool error] ${body}` : body,
        });
      } else if (block.type === "text" && typeof block.text === "string") {
        if (block.text.trim()) texts.push(block.text);
      }
    }
    if (texts.length > 0) out.push({ role: "user", content: texts.join("\n") });
  }
  return out;
}

function anthropicUsage(usage) {
  return {
    input_tokens: number(usage?.prompt_tokens ?? usage?.input_tokens),
    output_tokens: number(usage?.completion_tokens ?? usage?.output_tokens),
  };
}

function writeError(res, status, message) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {
      // Client already gone.
    }
    return;
  }
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      type: "error",
      error: { type: "api_error", message: String(message).slice(0, 500) },
    }),
  );
}

async function mistralRequest(config, body, signal) {
  const url = `${config.baseUrl}/openai/v1/chat/completions`;
  const send = (payload) =>
    fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: payload.stream ? "text/event-stream" : "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-cache",
      },
      body: JSON.stringify(payload),
      signal,
    });

  let response = await send(body);
  if (response.ok) return response;
  if (body.reasoning_effort && (response.status === 400 || response.status === 422)) {
    const detail = await response.text().catch(() => "");
    debug(`retrying without reasoning_effort: ${response.status} ${detail.slice(0, 200)}`);
    const retry = { ...body };
    delete retry.reasoning_effort;
    response = await send(retry);
    if (response.ok) return response;
  }
  const detail = await response.text().catch(() => "");
  throw new Error(`Mistral ${response.status}: ${detail.slice(0, 400)}`);
}

function upstreamBody(body, stream) {
  const tools = convertTools(body.tools);
  const toolChoice = tools.length > 0 ? convertToolChoice(body.tool_choice) : undefined;
  const messages = [];
  const system = systemText(body.system);
  if (system) messages.push({ role: "system", content: system });
  messages.push(...convertMessages(body.messages));
  const request = {
    model: v10Model(),
    messages,
    stream,
    temperature: number(body.temperature, 0.4),
    max_tokens: Math.max(1, Math.min(number(body.max_tokens, 4096), 8192)),
    reasoning_effort: "none",
    ...(body.top_p !== undefined ? { top_p: number(body.top_p, 0.95) } : {}),
    ...(Array.isArray(body.stop_sequences) && body.stop_sequences.length > 0
      ? { stop: body.stop_sequences }
      : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(toolChoice !== undefined ? { tool_choice: toolChoice } : {}),
    ...(stream ? { stream_options: { include_usage: true } } : {}),
  };
  return request;
}

function toolBlocksFromMessage(message) {
  const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
  return calls.map((call) => {
    const fn = call?.function ?? {};
    const input = parseToolInput(fn.arguments);
    return {
      type: "tool_use",
      id: typeof call?.id === "string" && call.id ? call.id : `toolu_${randomUUID()}`,
      name: typeof fn.name === "string" && fn.name ? fn.name : "tool",
      input,
    };
  });
}

function anthropicMessageFrom(data, requestBody) {
  const choice = data?.choices?.[0] ?? {};
  const message = choice.message ?? {};
  const content = [];
  const text = typeof message.content === "string" ? message.content.trim() : "";
  if (text) content.push({ type: "text", text });
  content.push(...toolBlocksFromMessage(message));
  const usage = anthropicUsage(data?.usage);
  return {
    id: typeof data?.id === "string" && data.id ? `msg_${data.id}` : `msg_${randomUUID()}`,
    type: "message",
    role: "assistant",
    model: v10Model(),
    content,
    stop_reason:
      content.some((block) => block.type === "tool_use")
        ? "tool_use"
        : choice.finish_reason === "length"
          ? "max_tokens"
          : "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: usage.input_tokens || estimateTokens(requestBody),
      output_tokens: usage.output_tokens,
    },
  };
}

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function mergeToolDelta(store, calls) {
  for (const call of Array.isArray(calls) ? calls : []) {
    const index = Number.isInteger(call?.index) ? call.index : store.size;
    const current = store.get(index) ?? { id: "", name: "", arguments: "" };
    if (typeof call?.id === "string" && call.id) current.id = call.id;
    const fn = call?.function ?? {};
    if (typeof fn.name === "string" && fn.name) {
      current.name = current.name || fn.name;
    }
    if (typeof fn.arguments === "string" && fn.arguments) {
      current.arguments += fn.arguments;
    }
    store.set(index, current);
  }
}

function parseSseBlock(block) {
  const lines = block.split("\n");
  const data = [];
  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;
    let value = line.slice(5);
    if (value.startsWith(" ")) value = value.slice(1);
    data.push(value);
  }
  if (data.length === 0) return null;
  const raw = data.join("\n");
  if (raw === "[DONE]") return "[DONE]";
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function streamAnthropic(res, response, requestBody) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();

  const inputTokens = estimateTokens(requestBody);
  sse(res, "message_start", {
    type: "message_start",
    message: {
      id: `msg_${randomUUID()}`,
      type: "message",
      role: "assistant",
      model: v10Model(),
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: 0 },
    },
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let textOpen = false;
  let textIndex = 0;
  const calls = new Map();
  let usage = { input_tokens: inputTokens, output_tokens: 0 };
  let finishReason = null;

  const ensureTextBlock = () => {
    if (textOpen) return;
    textOpen = true;
    sse(res, "content_block_start", {
      type: "content_block_start",
      index: textIndex,
      content_block: { type: "text", text: "" },
    });
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
        const payload = parseSseBlock(block);
        if (payload === "[DONE]") continue;
        if (!payload) continue;
        if (payload.usage) usage = anthropicUsage(payload.usage);
        const choice = payload.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta ?? choice.message ?? {};
        const text = typeof delta.content === "string" ? delta.content : "";
        if (text) {
          ensureTextBlock();
          sse(res, "content_block_delta", {
            type: "content_block_delta",
            index: textIndex,
            delta: { type: "text_delta", text },
          });
        }
        mergeToolDelta(calls, delta.tool_calls);
        const messageToolCalls = choice.message?.tool_calls;
        if (messageToolCalls) mergeToolDelta(calls, messageToolCalls);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const payload = parseSseBlock(buffer);
      if (payload && payload !== "[DONE]") {
        if (payload.usage) usage = anthropicUsage(payload.usage);
        const choice = payload.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
      }
    }
  } catch (error) {
    debug(`stream failed: ${error instanceof Error ? error.message : error}`);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The stream may already be closed.
    }
  }

  if (textOpen) {
    sse(res, "content_block_stop", {
      type: "content_block_stop",
      index: textIndex,
    });
  }

  let index = textOpen ? 1 : 0;
  const ordered = [...calls.entries()].sort(([a], [b]) => a - b);
  for (const [, call] of ordered) {
    if (!call.name) continue;
    const input = parseToolInput(call.arguments);
    sse(res, "content_block_start", {
      type: "content_block_start",
      index,
      content_block: {
        type: "tool_use",
        id: call.id || `toolu_${randomUUID()}`,
        name: call.name,
        input: {},
      },
    });
    sse(res, "content_block_delta", {
      type: "content_block_delta",
      index,
      delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
    });
    sse(res, "content_block_stop", { type: "content_block_stop", index });
    index += 1;
  }

  const hasTools = [...calls.values()].some((call) => call.name);
  sse(res, "message_delta", {
    type: "message_delta",
    delta: {
      stop_reason: hasTools ? "tool_use" : finishReason === "length" ? "max_tokens" : "end_turn",
      stop_sequence: null,
    },
    usage: { output_tokens: usage.output_tokens },
  });
  sse(res, "message_stop", { type: "message_stop" });
  res.end();
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

export function startAnthropicProxy() {
  const server = createServer(async (req, res) => {
    try {
      debug(`${req.method} ${req.url}`);
      if (req.method === "OPTIONS") {
        res.writeHead(204).end();
        return;
      }
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, model: v10Model() }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              {
                type: "model",
                id: v10Model(),
                display_name: v10Model(),
                created_at: new Date().toISOString(),
              },
            ],
            has_more: false,
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname.startsWith("/v1/messages/count_tokens")
      ) {
        const body = await readBody(req);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ input_tokens: estimateTokens(body) }));
        return;
      }
      if (req.method === "POST" && url.pathname.startsWith("/v1/messages")) {
        const config = mistralConfig();
        if (!config) {
          writeError(res, 503, "MISTRAL_API_KEY is not configured for v10.");
          return;
        }
        const body = await readBody(req);
        const started = Date.now();
        if (env("ROCKO_V10_DEBUG")) {
          const system = systemText(body.system).replace(/\s+/g, " ");
          debug(
            `body model=${body.model} stream=${body.stream} msgs=${Array.isArray(body.messages) ? body.messages.length : 0} tools=${Array.isArray(body.tools) ? body.tools.map((t)=>t.name).join(",") : 0} max=${body.max_tokens} plan=${system.includes("Plan mode is active")} sys=${system.slice(0, 120)} first=${textFromContent(body.messages?.[0]?.content).replace(/\s+/g, " ").slice(0, 160)}`,
          );
        }
        const stream = body.stream === true;
        const upstream = upstreamBody(body, stream);
        const controller = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) controller.abort();
        });
        let response;
        try {
          response = await mistralRequest(config, upstream, controller.signal);
        } catch (error) {
          writeError(res, 502, error instanceof Error ? error.message : String(error));
          return;
        }
        if (!stream) {
          const data = await response.json().catch(() => null);
          if (!data) {
            writeError(res, 502, "Mistral returned an unreadable response.");
            return;
          }
          debug(`done ms=${Date.now() - started}`);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(anthropicMessageFrom(data, body)));
          return;
        }
        await streamAnthropic(res, response, body);
        debug(`done ms=${Date.now() - started}`);
        return;
      }
      writeError(res, 404, `No v10 proxy route for ${req.method} ${url.pathname}`);
    } catch (error) {
      debug(`handler failed: ${error instanceof Error ? error.stack : error}`);
      writeError(res, 500, error instanceof Error ? error.message : String(error));
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}
