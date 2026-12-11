import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sharedRateLimitStore } from "../lib/rate-limit-store";
import { multerErrorMessage, upload } from "./helpers";
import { isObjectStorageConfigured, uploadBlob } from "../blob-storage";
import { attachmentUpload, safeUploadExtension } from "../lib/uploads";
import {
  extractAttachmentText,
  MAX_ATTACHMENTS,
} from "../lib/chat-attachments";
import {
  generateRoutine,
  generateTitle,
  isChatConfigured,
} from "../lib/rocko/v8_5/utility";
import {
  guardrailRejection,
  identityReply,
  sensitiveFinding,
} from "../lib/rocko/v8_5/guardrail";
import {
  createPipelineMetrics,
  type ChatAttachment,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import { v75RouteTimeoutMs } from "../lib/rocko/v7_5/config";
import { v8RouteTimeoutMs } from "../lib/rocko/v8/config";
import { v85RouteTimeoutMs } from "../lib/rocko/v8_5/config";
import { v9RouteTimeoutMs } from "../lib/rocko/v9/config";
import { v10RouteTimeoutMs } from "../lib/rocko/v10/config";
import { v11RouteTimeoutMs } from "../lib/rocko/v11/config";
import { v12RouteTimeoutMs } from "../lib/rocko/v12/config";
import { v13RouteTimeoutMs } from "../lib/rocko/v13/config";
import { v14RouteTimeoutMs } from "../lib/rocko/v14/config";
import { v14_5RouteTimeoutMs } from "../lib/rocko/v14_5/config";
import { v15RouteTimeoutMs } from "../lib/rocko/v15/config";
import { v16Model, v16RouteTimeoutMs } from "../lib/rocko/v16/config";
import { resolveAction, resolveInput } from "../lib/rocko/v16/gates";
import {
  resolvePermission as resolveRockbotPermission,
  resolveUserInput as resolveRockbotInput,
} from "../lib/rocko/rockbot/gates";
import {
  isContextualAppTurn,
  recentConversationText,
} from "../lib/rocko/v16/context";
import { checkRetryDecision } from "../lib/rocko/v11/retry-check";
import { enabledUserMcpServers } from "../lib/mcp/user-servers";
import {
  composioAppMatches,
  composioConnectedToolkits,
  composioConnectorServer,
  composioToolkit,
  detectContextToolkits,
  detectRequiredComposioToolkits,
  isComposioConfigured,
  mentionsComposioApp,
  wantsComposioTools,
} from "../lib/composio";
import {
  detectMissingMcpRequest,
  type MissingMcpRequest,
} from "../lib/mcp/connect-request";
import type { User, UserMcpServerConfig } from "@shared/schema";
import type {
  PipelineId,
  PipelineWireEvent,
  Rejection,
} from "../lib/rocko/shared/events";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";
import { decideRockbotLane } from "../lib/rocko/rockbot/lane";
import { getComputerService } from "../lib/rocko/computer/service";
import { signComputerToken } from "../lib/rocko/computer/token";
import { assessRockbotUtility } from "../lib/rocko/rockbot/utility";
import { scheduleStyleSample } from "../lib/rocko/user-style/service";
import {
  activeRockbotRun,
  completeRockbotRun,
  createRockbotRun,
  recordRunEvent,
  isRunLimitError,
  cancelRockbotRun,
  getRockbotRun,
  loadRockbotRun,
  subscribeRockbotRun,
  type RockbotRun,
} from "../lib/rocko/rockbot/runs";
import type { RockbotEvent } from "../../shared/rockbot/events";
import { fallbackTitleFromPrompt } from "@shared/title";
import { fixTypos } from "@shared/typos";

const APP_ACTION =
  /\b(?:add|archive|book|buy|cancel|check|complete|create|delete|download|draft|edit|email|fetch|find|forward|get|invite|list|look\s+up|make|move|open|order|post|read|remove|reply|reserve|run|save|schedule|search|send|set|share|show|update|upload|write)\b/i;

function isChatAttachmentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.pathname.startsWith("/api/objects/chat-attachments/");
  } catch {
    return false;
  }
}

const chatAttachmentSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  type: z.string().trim().max(120),
  size: z.number().int().nonnegative().max(25 * 1024 * 1024),
  kind: z.enum(["image", "file"]),
  url: z.string().url().max(1_000).refine(isChatAttachmentUrl, "Invalid attachment URL"),
  text: z.string().max(30_000).optional(),
});

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(32_000),
        attachments: z.array(chatAttachmentSchema).max(6).optional(),
      }),
    )
    .min(1)
    .max(40),
  userName: z.string().trim().max(80).optional(),
  attachments: z.array(chatAttachmentSchema).max(MAX_ATTACHMENTS).optional(),
  connectors: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  skills: z.array(z.string().trim().min(1).max(2_000)).max(20).optional(),
  skillCapabilities: z
    .array(
      z.object({
        id: z.string().trim().max(80).optional(),
        name: z.string().trim().min(1).max(60),
        description: z.string().trim().max(300).optional(),
        instructions: z.string().trim().min(1).max(2_000),
        enabled: z.boolean().optional(),
        attachments: z
          .array(
            z.object({
              id: z.string().trim().max(80).optional(),
              name: z.string().trim().min(1).max(200),
              type: z.string().trim().max(120).optional(),
              size: z.number().nonnegative().optional(),
              kind: z.enum(["image", "file"]).optional(),
              url: z.string().url().max(1_000).optional(),
              text: z.string().max(120_000).optional(),
            }),
          )
          .max(8)
          .optional(),
      }),
    )
    .max(20)
    .optional(),
  timeZone: z.string().trim().max(80).optional(),
  researchMode: z.boolean().optional(),
  computerMode: z.boolean().optional(),
  chatId: z.string().trim().max(80).optional(),
  messageId: z.string().trim().max(120).optional(),
});

const chatRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many messages. Please wait a moment." },
  store: sharedRateLimitStore("marco-chat"),
});

const runStatusRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many status checks. Please wait a moment." },
  store: sharedRateLimitStore("marco-run-status"),
});

const titleRequestSchema = z.object({
  message: z.string().trim().min(1).max(8_000),
  reply: z.string().trim().max(8_000).optional(),
});

const titleRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many title requests. Please wait a moment." },
  store: sharedRateLimitStore("marco-title"),
});

const TITLE_TIMEOUT_MS = 8_000;

const retryCheckSchema = z.object({
  prompt: z.string().trim().min(1).max(8_000),
  answer: z.string().trim().min(1).max(24_000),
  reason: z.string().trim().max(2_000).optional(),
});

const retryCheckLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many retry checks. Please wait a moment." },
  store: sharedRateLimitStore("marco-retry-check"),
});

const routineRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(2_000),
});

const routineRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many routine requests. Please wait a moment." },
  store: sharedRateLimitStore("marco-routine"),
});

const ROUTINE_TIMEOUT_MS = 20_000;

const HEARTBEAT_MS = 15_000;
const STRIKE_LIMIT = 4;
const STRIKE_WINDOW_MS = 10 * 60_000;
const strikes = new Map<string, { count: number; resetAt: number }>();

function requestedPipeline(req: Request): PipelineId {
  const path = req.path.replace(/\/+$/, "");
  if (path.endsWith("/rockbot")) return "rockbot";
  if (path.endsWith("/v16")) return "v16";
  return selectedPipelineId();
}

function routeTimeoutMs(pipelineId: PipelineId): number {
  const parsed = Number.parseInt((process.env.ROCKO_ROUTE_TIMEOUT_MS ?? "").trim(), 10);
  if (Number.isFinite(parsed) && parsed >= 30_000 && parsed <= 600_000) {
    return parsed;
  }
  if (pipelineId === "rockbot") return 960_000;
  if (pipelineId === "v16") return v16RouteTimeoutMs();
  if (pipelineId === "v8.5") return v85RouteTimeoutMs();
  if (pipelineId === "v15") return v15RouteTimeoutMs();
  if (pipelineId === "v14.5") return v14_5RouteTimeoutMs();
  if (pipelineId === "v14") return v14RouteTimeoutMs();
  if (pipelineId === "v13") return v13RouteTimeoutMs();
  if (pipelineId === "v12") return v12RouteTimeoutMs();
  if (pipelineId === "v11") return v11RouteTimeoutMs();
  if (pipelineId === "v10") return v10RouteTimeoutMs();
  if (pipelineId === "v9") return v9RouteTimeoutMs();
  if (pipelineId === "v8") return v8RouteTimeoutMs();
  if (pipelineId === "v7.5") return v75RouteTimeoutMs();
  if (pipelineId === "v7") return v75RouteTimeoutMs();
  if (pipelineId === "v6") return 90_000;
  if (pipelineId === "v4") return 60_000;
  return pipelineId === "v3" ? 240_000 : 120_000;
}

function fallbackChatTitle(text: string): string {
  return fallbackTitleFromPrompt(text.replace(/\s+/g, " ").trim());
}

function clientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function isEvading(req: Request): boolean {
  const key = clientKey(req);
  const entry = strikes.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    strikes.delete(key);
    return false;
  }
  return entry.count >= STRIKE_LIMIT;
}

function recordBlock(req: Request): void {
  const key = clientKey(req);
  const now = Date.now();
  const entry = strikes.get(key);
  if (!entry || entry.resetAt <= now) {
    strikes.set(key, { count: 1, resetAt: now + STRIKE_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function deny(
  req: Request,
  res: Response,
  status: number,
  payload: { code: string; message: string; support?: unknown },
  countStrike = true,
): Response {
  if (countStrike) recordBlock(req);
  return res.status(status).json(payload);
}

function writeEvent(res: Response, payload: PipelineWireEvent): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch {
    // The client disconnected while the model was still generating.
  }
}

function sendCannedReply(res: Response, text: string): void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: "content", delta: text })}\n\n`);
  res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
  res.end();
}

interface V16ConnectorNotice {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

function writeV16DirectEvents(
  res: Response,
  input: { text: string; connectors?: V16ConnectorNotice[] },
): void {
  let seq = 0;
  const send = (payload: Record<string, unknown>) => {
    seq += 1;
    writeEvent(res, { ...payload, seq } as unknown as PipelineWireEvent);
  };
  const turnId = `turn_${randomUUID()}`;
  const startedAt = Date.now();
  send({
    type: "turn.started",
    turnId,
    model: v16Model(),
    lane: "direct",
    reasoningEffort: "none",
    startedAt,
  });
  for (const connector of input.connectors ?? []) {
    send({
      type: "connector.required",
      connector: {
        toolkit: connector.toolkit,
        name: connector.name,
        reason: connector.reason,
        ...(connector.url ? { url: connector.url } : {}),
      },
    });
  }
  send({ type: "phase", phase: "answering" });
  send({ type: "answer.started" });
  send({ type: "answer.delta", delta: input.text });
  send({
    type: "answer.completed",
    text: input.text,
    citations: [],
    verification: "verified",
  });
  send({
    type: "turn.completed",
    status: "done",
    durationMs: Math.max(0, Date.now() - startedAt),
  });
}

function sendV16Direct(
  res: Response,
  input: { text: string; connectors?: V16ConnectorNotice[] },
): void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  writeV16DirectEvents(res, input);
  res.end();
}

function sendV16Answer(res: Response, text: string): void {
  sendV16Direct(res, { text });
}

function sendRockbotDirect(
  res: Response,
  input: { text: string; connectors?: V16ConnectorNotice[] },
): void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  const turnId = `turn_${randomUUID()}`;
  const sessionId = "rockbot_direct";
  let seq = 0;
  const send = (body: Record<string, unknown>) => {
    seq += 1;
    const now = Date.now();
    writeEvent(res, {
      ...body,
      id: `evt_${randomUUID()}`,
      sessionId,
      turnId,
      taskId: null,
      seq,
      ts: now,
    } as unknown as PipelineWireEvent);
  };
  send({
    type: "turn_start",
    data: { model: "rockbot", startedAt: Date.now() },
  });
  for (const connector of input.connectors ?? []) {
    send({
      type: "connector_required",
      data: {
        toolkit: connector.toolkit,
        name: connector.name,
        reason: connector.reason,
        ...(connector.url ? { url: connector.url } : {}),
      },
    });
  }
  send({ type: "final_delta", data: { delta: input.text } });
  send({ type: "final", data: { text: input.text } });
  send({
    type: "turn_end",
    data: { status: "done", durationMs: 0 },
  });
  res.end();
}

function sendV16Connector(res: Response, setup: MissingMcpRequest, text: string): void {
  sendV16Direct(res, {
    text,
    connectors: [
      {
        toolkit: setup.serverId ?? setup.name,
        name: setup.name,
        reason: setup.reason,
        url: "/build/connectors",
      },
    ],
  });
}

function sendMcpSetup(res: Response, setup: MissingMcpRequest): void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  writeEvent(res, {
    type: "mcp_setup",
    id: randomUUID(),
    name: setup.name,
    reason: setup.reason,
    ...(setup.serverId ? { serverId: setup.serverId } : {}),
  });
  writeEvent(res, {
    type: "content",
    delta: setup.serverId
      ? `${setup.name} is set up but turned off. Enable it below and I’ll continue automatically.`
      : setup.name === "MCP server"
        ? "Connect the MCP server you want to use below. I’ll continue automatically as soon as it’s connected."
        : `To use ${setup.name}, connect its MCP server below. I’ll continue automatically as soon as it’s connected.`,
  });
  writeEvent(res, { type: "done" });
  res.end();
}

function sendRejection(res: Response, rejection: Rejection): void {
  writeEvent(res, {
    type: "error",
    code: rejection.payload.code,
    message: rejection.payload.message,
    ...(rejection.payload.support ? { details: { support: rejection.payload.support } } : {}),
  });
}

function chatAttachmentUpload(
  req: Request,
  res: Response,
  next: (error?: unknown) => void,
): void {
  upload.array("files", MAX_ATTACHMENTS)(req, res, (error) => {
    if (!error) return next();
    if (
      error &&
      typeof error === "object" &&
      (error as { name?: unknown }).name === "MulterError"
    ) {
      res.status(400).json({
        message: multerErrorMessage(error as never),
      });
      return;
    }
    next(error);
  });
}

function absoluteObjectUrl(req: Request, value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const forwarded = (req.get("x-forwarded-proto") ?? "").split(",")[0].trim();
  const host = req.get("host") ?? "";
  const localHost = /^(?:localhost|127\.|0\.0\.0\.0|\[::1\]|::1)/i.test(host);
  const protocol = forwarded || (localHost ? req.protocol || "http" : "https");
  const base =
    process.env.PUBLIC_BASE_URL?.replace(/\/+$/, "") || `${protocol}://${host}`;
  try {
    return new URL(value, `${base}/`).toString();
  } catch {
    return value;
  }
}

async function runChatPipeline(
  req: Request,
  res: Response,
  input: {
    messages: {
      role: "user" | "assistant";
      content: string;
      attachments?: ChatAttachment[];
    }[];
    userName?: string;
    attachments?: ChatAttachment[];
    connectors?: string[];
    skills?: string[];
    skillCapabilities?: {
      id?: string;
      name: string;
      description?: string;
      instructions: string;
      enabled?: boolean;
      attachments?: {
        id?: string;
        name: string;
        type?: string;
        size?: number;
        kind?: "image" | "file";
        url?: string;
        text?: string;
      }[];
    }[];
    timeZone?: string;
    researchMode?: boolean;
    computerMode?: boolean;
    chatId?: string;
    messageId?: string;
  },
): Promise<void> {
  const requestStartedAt = Date.now();
  const selected = requestedPipeline(req);
  let controller = new AbortController();
  let clientGone = false;
  const onClose = () => {
    if (res.writableEnded) return;
    clientGone = true;
    if (selected !== "rockbot") controller.abort();
  };
  res.on("close", onClose);

  const latestMessage = input.messages[input.messages.length - 1]?.content ?? "";
  const laneDecision =
    selected === "rockbot"
      ? await decideRockbotLane({
          message: latestMessage,
          history: input.messages.slice(0, -1).map((message) => ({
            role: message.role,
            content: message.content,
            ...(message.attachments && message.attachments.length > 0
              ? {
                  attachments: message.attachments.map((attachment) => ({
                    name: attachment.name,
                    kind: attachment.kind,
                    type: attachment.type,
                  })),
                }
              : {}),
          })),
          ...(input.attachments && input.attachments.length > 0
            ? { attachments: input.attachments }
            : {}),
          ...(input.researchMode ? { researchMode: true } : {}),
          ...(input.computerMode ? { computerMode: true } : {}),
        })
      : null;
  const account = req.user as User | undefined;
  if (account) {
    const configuredMcpServers = account.uiPreferences?.mcpServers ?? [];
    let missingMcp = detectMissingMcpRequest(latestMessage, configuredMcpServers);
    // A request that merely uses a known app is not an MCP setup request.
    // Check the user's live Composio connections before telling them to
    // connect an app they already connected.
    if (missingMcp?.kind === "usage" && isComposioConfigured()) {
      try {
        const connected = await composioConnectedToolkits(
          account.id,
          controller.signal,
        );
        if (composioAppMatches(missingMcp.name, connected)) missingMcp = null;
      } catch {
        // Fall through to the normal setup prompt when Composio is unavailable.
      }
    }
    if (missingMcp) {
      if (selected === "v16") {
        sendV16Connector(
          res,
          missingMcp,
          missingMcp.serverId
            ? `${missingMcp.name} is set up but turned off. Enable it in Connectors and ask me again.`
            : `To use ${missingMcp.name}, connect it in Connectors first. Then ask me again and I’ll continue.`,
        );
      } else if (selected === "rockbot") {
        sendRockbotDirect(res, {
          text: missingMcp.serverId
            ? `${missingMcp.name} is set up but turned off. Enable it in Connectors and ask me again.`
            : `To use ${missingMcp.name}, connect it in Connectors first. Then ask me again and I’ll continue.`,
          connectors: [
            {
              toolkit: missingMcp.serverId ?? missingMcp.name,
              name: missingMcp.name,
              reason: missingMcp.reason,
              url: "/build/connectors",
            },
          ],
        });
      } else {
        sendMcpSetup(res, missingMcp);
      }
      return;
    }
  }
  const hasAttachments = (input.attachments?.length ?? 0) > 0;
  const hasImageLink = /https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif)\b/i.test(
    latestMessage,
  );
  // v7/v7.5/v8/v8.5 and v11 can see images; every other pipeline (including
  // the v9/v10 harnesses, which are text-only) is rerouted to v7.5 on image
  // turns.
  const pipelineId: PipelineId =
    (hasAttachments || hasImageLink) &&
    selected !== "v7" &&
    selected !== "v7.5" &&
    selected !== "v8" &&
    selected !== "v8.5" &&
    selected !== "v11" &&
    selected !== "v12" &&
    selected !== "v13" &&
    selected !== "v14" &&
    selected !== "v14.5" &&
    selected !== "v15" &&
    selected !== "v16" &&
    selected !== "rockbot"
      ? "v7.5"
      : selected;
  const metrics = createPipelineMetrics(pipelineId);
  metrics.startedAt = requestStartedAt;
  if (laneDecision) {
    metrics.lane = laneDecision.lane;
    metrics.decisionMs = laneDecision.latencyMs;
    metrics.decisionSource = laneDecision.source;
    if (laneDecision.source === "d1") metrics.decisionCalls += 1;
  }
  const pipeline = getChatPipeline(pipelineId);
  const ownerKey =
    (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
  const chatId = input.chatId?.trim() || `ephemeral_${randomUUID()}`;
  const messageId = input.messageId?.trim() || `msg_${randomUUID()}`;
  let run: RockbotRun | undefined;
  if (selected === "rockbot") {
    if (activeRockbotRun(ownerKey, chatId)) {
      res.status(409).json({
        code: "run_active",
        message: "RockBot is still working on this chat.",
        chatId,
      });
      return;
    }
    try {
      run = createRockbotRun({ ownerKey, chatId, messageId });
      controller = run.controller;
    } catch (error) {
      if (isRunLimitError(error)) {
        res.status(429).json({
          code: "run_limit",
          message: error instanceof Error ? error.message : "RockBot is busy.",
        });
        return;
      }
      throw error;
    }
  }

  if (!clientGone) {
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    res.socket?.setNoDelay(true);
    res.write(": connected\n\n");
  }

  const heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(": ping\n\n");
    } catch {
      // The close handler aborts the upstream.
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();
  const totalTimer = setTimeout(() => controller.abort(), routeTimeoutMs(pipelineId));
  totalTimer.unref?.();

  const context: PipelineContext = {
    signal: controller.signal,
    write: (event) => {
      if (run) recordRunEvent(run, event as unknown as RockbotEvent);
      if (!clientGone) writeEvent(res, event);
    },
    abort: () => controller.abort(),
    log: (message) => console.info(`[rocko] ${message}`),
    recordBlock: () => recordBlock(req),
    isEvading: isEvading(req),
    country: req.get("cf-ipcountry") ?? req.get("x-vercel-ip-country"),
    acceptLanguage: req.get("accept-language"),
    metrics,
  };

  const userMcpServers = enabledUserMcpServers(account ?? null);
  const connectorMcpServers: UserMcpServerConfig[] = [];
  const composioToolkits: string[] = [];
  const appIntentText = input.messages
    .filter((message) => message.role === "user")
    .slice(-3)
    .map((message) => message.content)
    .join("\n")
    .slice(-4_000);
  const contextInput = { messages: input.messages, clientKey: "" };
  const contextFollowUp = isContextualAppTurn(contextInput, latestMessage);
  const requiredIntentText = contextFollowUp
    ? recentConversationText(contextInput, 6)
    : latestMessage;
  const requiredToolkitIds =
    selected === "rockbot"
      ? []
      : account &&
          (APP_ACTION.test(latestMessage) || contextFollowUp) &&
          mentionsComposioApp(requiredIntentText)
        ? contextFollowUp
          ? detectContextToolkits(requiredIntentText)
          : detectRequiredComposioToolkits(requiredIntentText)
        : [];
  const requiredToolkitNames = requiredToolkitIds.map(
    (id) => composioToolkit(id)?.name ?? id,
  );
  const composioServerWithRetry = async (
    toolkits: string[],
  ): Promise<UserMcpServerConfig | null> => {
    if (!account) return null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const server = await composioConnectorServer(
          account.id,
          toolkits,
          controller.signal,
        );
        if (server) return server;
      } catch (error) {
        context.log(
          `composio session attempt ${attempt + 1} failed · ${
            error instanceof Error ? error.message.slice(0, 160) : "request failed"
          }`,
        );
      }
      if (attempt === 0 && !controller.signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    return null;
  };

  if (
    selected !== "rockbot" &&
    account &&
    isComposioConfigured() &&
    (mentionsComposioApp(appIntentText) || requiredToolkitIds.length > 0)
  ) {
    try {
      const connected = await composioConnectedToolkits(account.id, controller.signal);
      const missing = requiredToolkitIds.filter((toolkit) => !connected.includes(toolkit));
      if (selected !== "v16") {
        for (const toolkit of missing) {
          const info = composioToolkit(toolkit);
          writeEvent(res, {
            type: "connector_setup",
            toolkit,
            name: info?.name ?? toolkit,
            reason: `Connect ${info?.name ?? toolkit} so Rocko can do this.`,
            url: "/build/connectors",
          });
        }
      }
      // Basic app requests should use the connected session directly. Include
      // required toolkits even when the connection list is stale or partial so
      // Rocko never preemptively asks a connected user to connect again.
      const enabledToolkits = [...new Set([...connected, ...requiredToolkitIds])];
      if (
        enabledToolkits.length > 0 &&
        (requiredToolkitIds.length > 0 ||
          wantsComposioTools(appIntentText, enabledToolkits))
      ) {
        const server = await composioServerWithRetry(enabledToolkits);
        if (server) {
          connectorMcpServers.push(server);
          composioToolkits.push(...enabledToolkits);
        } else {
          context.log(
            `composio session unavailable for ${enabledToolkits.join(",")}`,
          );
        }
      }
    } catch (error) {
      context.log(
        `composio unavailable · ${
          error instanceof Error ? error.message.slice(0, 160) : "request failed"
        }`,
      );
      if (selected === "v16" && requiredToolkitIds.length > 0) {
        try {
          const server = await composioServerWithRetry(requiredToolkitIds);
          if (server) {
            connectorMcpServers.push(server);
            composioToolkits.push(...requiredToolkitIds);
          }
        } catch (fallbackError) {
          context.log(
            `composio session unavailable · ${
              fallbackError instanceof Error
                ? fallbackError.message.slice(0, 160)
                : "request failed"
            }`,
          );
        }
      }
    }
  }
  const connectors = Array.from(
    new Set([
      ...(input.connectors ?? []),
      ...composioToolkits.map((id) => composioToolkit(id)?.name ?? id),
    ]),
  );

  const accountSkills = (account?.uiPreferences?.skills ?? []).filter(
    (skill) => skill.enabled !== false,
  );
  const mergedSkills = new Map<string, NonNullable<typeof input.skillCapabilities>[number]>();
  for (const skill of accountSkills) mergedSkills.set(skill.id, skill);
  for (const skill of input.skillCapabilities ?? []) {
    mergedSkills.set(skill.id ?? skill.name, skill);
  }
  const skillCapabilities = [...mergedSkills.values()];

  try {
    const result = await pipeline.run(
      {
        messages: input.messages,
        userName: input.userName,
        clientKey: clientKey(req),
        sandboxKey:
          (req as Request & { user?: { id?: string } }).user?.id ?? clientKey(req),
        ...(input.chatId ? { chatId: input.chatId } : {}),
        country: context.country,
        acceptLanguage: context.acceptLanguage,
        ...(input.attachments && input.attachments.length > 0
          ? { attachments: input.attachments }
          : {}),
        ...(connectors.length > 0 ? { connectors } : {}),
        ...(userMcpServers.length > 0 ? { mcpServers: userMcpServers } : {}),
        ...(connectorMcpServers.length > 0 ? { connectorMcpServers } : {}),
        ...(input.skills && input.skills.length > 0
          ? { skills: input.skills }
          : {}),
        ...(skillCapabilities.length > 0 ? { skillCapabilities } : {}),
        ...(skillCapabilities.length > 0
          ? { skills: skillCapabilities.map((skill) => skill.name) }
          : {}),
        ...(requiredToolkitNames.length > 0
          ? { requiredToolkits: requiredToolkitNames }
          : {}),
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
        ...(input.researchMode ? { researchMode: true } : {}),
        ...(input.computerMode ? { computerMode: true } : {}),
        ...(laneDecision
          ? {
              lane: input.computerMode ? "agentic" : laneDecision.lane,
              laneDecisionMs: laneDecision.latencyMs,
              laneDecisionSource: laneDecision.source,
            }
          : input.computerMode
            ? { lane: "agentic" }
            : {}),
      },
      context,
    );
    if (run) {
      completeRockbotRun(
        run,
        result.completed
          ? "completed"
          : controller.signal.aborted
            ? "cancelled"
            : "failed",
      );
    }
    if (selected === "rockbot" && result.completed && account) {
      void scheduleStyleSample(account.id, latestMessage);
    }
    if (result.rejection && !clientGone) {
      if (result.rejection.countStrike) recordBlock(req);
      sendRejection(res, result.rejection);
    }
    console.info(
      `[rocko] pipeline=${pipelineId} skills=${metrics.skillIds.join(",") || "-"} format=${
        metrics.format ?? "-"
      }${metrics.lane ? ` lane=${metrics.lane}` : ""}${
        metrics.decisionMs !== undefined ? ` decision=${metrics.decisionMs}ms` : ""
      } tokens=${metrics.totalTokens} modelCalls=${metrics.modelCalls} toolCalls=${
        metrics.toolCalls
      } latency=${Date.now() - metrics.startedAt}ms firstEvent=${
        metrics.firstEventAt ? metrics.firstEventAt - metrics.startedAt : "-"
      }ms plan=${metrics.firstPlanAt ? metrics.firstPlanAt - metrics.startedAt : "-"}ms planToken=${
        metrics.firstPlanTokenAt ? metrics.firstPlanTokenAt - metrics.startedAt : "-"
      }ms task=${metrics.firstTaskAt ? metrics.firstTaskAt - metrics.startedAt : "-"}ms tool=${
        metrics.firstToolPreviewAt ? metrics.firstToolPreviewAt - metrics.startedAt : "-"
      }ms final=${metrics.finalStartAt ? metrics.finalStartAt - metrics.startedAt : "-"}ms ttft=${
        metrics.firstContentAt ? metrics.firstContentAt - metrics.startedAt : "-"
      }ms fallbacks=${metrics.fallbackReasons.join(",") || "-"}`,
    );
  } catch (error) {
    if (run) {
      completeRockbotRun(
        run,
        controller.signal.aborted ? "cancelled" : "failed",
        error instanceof Error ? error.message.slice(0, 300) : "pipeline failed",
      );
    }
    if (!clientGone) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[rocko] chat pipeline failed: ${detail}`);
      writeEvent(res, {
        type: "error",
        message: "Rocko couldn't reply right now. Please try again.",
      });
    }
  } finally {
    clearInterval(heartbeat);
    clearTimeout(totalTimer);
    res.off("close", onClose);
    if (!res.writableEnded && !res.destroyed) res.end();
  }
}

export function registerChatRoutes(app: Express): void {
  void import("../lib/mcp/client").then(({ warmMcpSandbox }) => {
    void warmMcpSandbox((line) => console.info(`[rocko] ${line}`)).catch(() => {});
  });

  app.post("/api/chat/title", titleRateLimiter, async (req: Request, res: Response) => {
    const parsed = titleRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Send a message first." });
    }

    const titleMessage = fixTypos(parsed.data.message);
    const fallback = fallbackChatTitle(titleMessage);
    if (!isChatConfigured()) {
      return res.json({ title: fallback });
    }

    try {
      const title = await generateTitle(
        titleMessage,
        AbortSignal.timeout(TITLE_TIMEOUT_MS),
        parsed.data.reply,
      );
      return res.json({ title: title || fallback });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[rocko] title generation failed: ${detail}`);
      return res.json({ title: fallback });
    }
  });

  app.post(
    "/api/chat/retry-check",
    retryCheckLimiter,
    async (req: Request, res: Response) => {
      const parsed = retryCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ message: "Send the prompt and the answer first." });
      }
      try {
        const check = await checkRetryDecision({
          prompt: parsed.data.prompt,
          answer: parsed.data.answer,
          reason: parsed.data.reason ?? null,
          timeoutMs: 2_500,
        });
        return res.json({
          retry: check.retry,
          reason: check.reason,
          verdict: check.verdict,
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(`[rocko] retry check failed: ${detail}`);
        return res.json({ retry: true, reason: null, verdict: null });
      }
    },
  );

  app.post("/api/chat/routine", routineRateLimiter, async (req: Request, res: Response) => {    const parsed = routineRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Describe the routine first." });
    }
    if (!isChatConfigured()) {
      return res.json({ routine: null });
    }

    try {
      const routine = await generateRoutine(
        parsed.data.prompt,
        AbortSignal.timeout(ROUTINE_TIMEOUT_MS),
      );
      if (!routine) return res.json({ routine: null });
      return res.json({
        routine: {
          ...routine,
          name: fixTypos(routine.name),
          description: fixTypos(routine.description),
          prompt: fixTypos(routine.prompt),
          steps: routine.steps.map((step) => fixTypos(step)),
        },
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[rocko] routine generation failed: ${detail}`);
      return res.json({ routine: null });
    }
  });

  app.post(
    "/api/chat/attachments",
    chatAttachmentUpload,
    async (req: Request, res: Response) => {
      const files = Array.isArray(req.files) ? req.files : [];
      if (files.length === 0) {
        return res.status(400).json({ message: "Choose at least one file." });
      }
      if (!isObjectStorageConfigured()) {
        return res.status(503).json({
          message: "File uploads are not configured on this server.",
        });
      }

      try {
        const day = new Date().toISOString().slice(0, 10);
        const attachments: ChatAttachment[] = [];
        for (const file of files) {
          const info = attachmentUpload(file);
          const id = randomUUID();
          const extension = info.ext || safeUploadExtension(file.originalname);
          const pathname = `chat-attachments/${day}/${id}${extension}`;
          const { url } = await uploadBlob({
            pathname,
            body: file.buffer,
            contentType: info.contentType,
          });
          const extracted =
            info.kind === "file" && file.size <= 15 * 1024 * 1024
              ? await extractAttachmentText({
                  name: file.originalname,
                  type: info.contentType,
                  buffer: file.buffer,
                })
              : null;
          attachments.push({
            id,
            name: file.originalname.trim().slice(0, 200) || "attachment",
            type: info.contentType,
            size: file.size,
            kind: info.kind,
            url: absoluteObjectUrl(req, url),
            ...(extracted?.text ? { text: extracted.text } : {}),
          });
        }
        return res.status(201).json({ attachments });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(`[rocko] attachment upload failed: ${detail}`);
        return res.status(500).json({ message: "Failed to upload the files." });
      }
    },
  );

  const handleChat: RequestHandler = async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Send a message first." });
    }

    const messages = parsed.data.messages.filter((message) => message.content.trim().length > 0);
    if (messages.length === 0) {
      return res.status(400).json({ message: "Send a message first." });
    }

    const latest = messages[messages.length - 1];
    if (latest.role !== "user") {
      return res.status(400).json({ message: "Send a message first." });
    }

    const sensitive = sensitiveFinding(messages);
    if (sensitive) {
      if (isEvading(req)) {
        return deny(req, res, 422, {
          code: "evasion",
          message:
            "Repeated blocked attempts were detected. Please wait a few minutes and try again.",
        });
      }
      return deny(req, res, 422, {
        message: sensitive.message,
        code: "sensitive_content",
      });
    }

    const identity = identityReply(latest.content);
    if (identity) {
      const pipeline = requestedPipeline(req);
      if (pipeline === "v16") sendV16Answer(res, identity);
      else if (pipeline === "rockbot") sendRockbotDirect(res, { text: identity });
      else sendCannedReply(res, identity);
      return;
    }

    if (!isChatConfigured()) {
      console.warn("[rocko] Liquid AI is not configured");
      return res.status(503).json({
        message: "Rocko is not configured yet. Add LIQUID_API_KEY to the API environment.",
      });
    }

    const guard = guardrailRejection({
      message: latest.content,
      country: req.get("cf-ipcountry") ?? req.get("x-vercel-ip-country"),
      acceptLanguage: req.get("accept-language"),
      isEvading: isEvading(req),
    });
    if (guard) {
      return deny(
        req,
        res,
        422,
        {
          code: guard.code,
          message: guard.message,
          ...(guard.support ? { support: guard.support } : {}),
        },
        guard.countStrike,
      );
    }

    if (requestedPipeline(req) === "rockbot") {
      const utility = assessRockbotUtility({
        message: latest.content,
        history: messages.slice(0, -1),
        attachments: [
          ...(latest.attachments ?? []),
          ...(parsed.data.attachments ?? []),
        ],
        ...(parsed.data.researchMode ? { researchMode: true } : {}),
      });
      if (utility.kind !== "continue") {
        console.info(`[rocko] utility=${utility.kind}`);
        sendRockbotDirect(res, { text: utility.reply });
        return;
      }
    }

    await runChatPipeline(req, res, {
      messages,
      userName: parsed.data.userName,
      ...(parsed.data.attachments && parsed.data.attachments.length > 0
        ? { attachments: parsed.data.attachments as ChatAttachment[] }
        : {}),
      ...(parsed.data.connectors && parsed.data.connectors.length > 0
        ? { connectors: parsed.data.connectors }
        : {}),
      ...(parsed.data.skills && parsed.data.skills.length > 0
        ? { skills: parsed.data.skills }
        : {}),
      ...(parsed.data.skillCapabilities && parsed.data.skillCapabilities.length > 0
        ? { skillCapabilities: parsed.data.skillCapabilities }
        : {}),
      ...(parsed.data.timeZone ? { timeZone: parsed.data.timeZone } : {}),
      ...(parsed.data.researchMode ? { researchMode: true } : {}),
      ...(parsed.data.computerMode ? { computerMode: true } : {}),
      ...(parsed.data.chatId ? { chatId: parsed.data.chatId } : {}),
      ...(parsed.data.messageId ? { messageId: parsed.data.messageId } : {}),
    });
  };

  app.post("/api/chat", chatRateLimiter, handleChat);
  app.post("/api/chat/rockbot", chatRateLimiter, handleChat);
  app.post("/api/chat/v16", chatRateLimiter, handleChat);

  app.get(
    "/api/chat/rockbot/runs/:chatId",
    runStatusRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      const snapshot = await loadRockbotRun(ownerKey, chatId);
      if (!snapshot) return res.status(404).json({ message: "No RockBot run found." });
      return res.json({ run: snapshot });
    },
  );

  app.get(
    "/api/chat/rockbot/runs/:chatId/stream",
    runStatusRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      const after = Math.max(0, Number.parseInt(String(req.query.after ?? "0"), 10) || 0);
      const run = getRockbotRun(ownerKey, chatId);
      if (!run) {
        const snapshot = await loadRockbotRun(ownerKey, chatId);
        if (!snapshot) return res.status(404).json({ message: "No RockBot run found." });
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders();
        for (const event of snapshot.events) {
          if (event.seq > after) writeEvent(res, event as never);
        }
        res.end();
        return;
      }
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      let closed = false;
      const unsubscribe = subscribeRockbotRun(run, after, (event) => {
        if (!closed) writeEvent(res, event as never);
      });
      const heartbeat = setInterval(() => {
        if (closed || res.writableEnded || res.destroyed) return;
        try {
          res.write(": ping\n\n");
        } catch {
          // The connection is gone.
        }
      }, HEARTBEAT_MS);
      heartbeat.unref?.();
      const finish = () => {
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        if (!res.writableEnded && !res.destroyed) res.end();
      };
      res.on("close", () => {
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
      });
      if (run.status !== "running" && run.status !== "awaiting_approval" && run.status !== "awaiting_input") {
        finish();
        return;
      }
      void run.completion.then(finish);
    },
  );

  app.get(
    "/api/chat/rockbot/computer/:chatId",
    runStatusRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      const sessionId =
        typeof req.query.sessionId === "string"
          ? req.query.sessionId.trim().slice(0, 80)
          : null;
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      try {
        const view = await getComputerService().view(ownerKey, chatId, sessionId);
        if (!view) return res.status(404).json({ message: "No computer session found." });
        const { ownerKey: _owner, ...session } = view.session;
        const token = view.target
          ? signComputerToken({
              chatId,
              sessionId: view.session.sessionId,
              ownerKey,
            })
          : null;
        return res.json({
          session,
          view:
            view.target && token
              ? {
                  mode: "vnc",
                  path: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/vnc?sessionId=${encodeURIComponent(view.session.sessionId)}&token=${encodeURIComponent(token)}`,
                  password: view.target.password,
                  viewOnly: true,
                  control: view.session.control,
                }
              : null,
          frameUrl: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/frame`,
        });
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 240)
              : "The computer preview is unavailable.",
        });
      }
    },
  );

  app.post(
    "/api/chat/rockbot/computer/:chatId/resume",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      try {
        const view = await getComputerService().resume(ownerKey, chatId);
        if (!view) return res.status(404).json({ message: "No computer session found." });
        const { ownerKey: _owner, ...session } = view.session;
        const token = view.target
          ? signComputerToken({
              chatId,
              sessionId: view.session.sessionId,
              ownerKey,
            })
          : null;
        return res.json({
          session,
          view:
            view.target && token
              ? {
                  mode: "vnc",
                  path: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/vnc?sessionId=${encodeURIComponent(view.session.sessionId)}&token=${encodeURIComponent(token)}`,
                  password: view.target.password,
                  viewOnly: true,
                  control: view.session.control,
                }
              : null,
          frameUrl: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/frame`,
        });
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 240)
              : "The computer could not resume.",
        });
      }
    },
  );

  app.post(
    "/api/chat/rockbot/computer/:chatId/takeover",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      try {
        const view = await getComputerService().takeover(ownerKey, chatId);
        if (!view) return res.status(404).json({ message: "No computer session found." });
        const { ownerKey: _owner, ...session } = view.session;
        const token = view.target
          ? signComputerToken({
              chatId,
              sessionId: view.session.sessionId,
              ownerKey,
              control: "user",
            })
          : null;
        return res.json({
          session,
          view:
            view.target && token
              ? {
                  mode: "vnc",
                  path: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/vnc?sessionId=${encodeURIComponent(view.session.sessionId)}&token=${encodeURIComponent(token)}`,
                  password: view.target.password,
                  viewOnly: false,
                  control: "user",
                }
              : null,
          frameUrl: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/frame`,
        });
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 240)
              : "The computer could not be taken over.",
        });
      }
    },
  );

  app.post(
    "/api/chat/rockbot/computer/:chatId/release",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      try {
        const view = await getComputerService().releaseControl(ownerKey, chatId);
        if (!view) return res.status(404).json({ message: "No computer session found." });
        const { ownerKey: _owner, ...session } = view.session;
        const token = view.target
          ? signComputerToken({
              chatId,
              sessionId: view.session.sessionId,
              ownerKey,
              control: "agent",
            })
          : null;
        return res.json({
          session,
          view:
            view.target && token
              ? {
                  mode: "vnc",
                  path: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/vnc?sessionId=${encodeURIComponent(view.session.sessionId)}&token=${encodeURIComponent(token)}`,
                  password: view.target.password,
                  viewOnly: true,
                  control: "agent",
                }
              : null,
          frameUrl: `/api/chat/rockbot/computer/${encodeURIComponent(chatId)}/frame`,
        });
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 240)
              : "The computer could not be returned to Rocko.",
        });
      }
    },
  );

  app.post(
    "/api/chat/rockbot/computer/:chatId/stop",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      const stopped = await getComputerService().stop(ownerKey, chatId);
      if (!stopped) return res.status(404).json({ message: "No computer session found." });
      return res.json({ ok: true });
    },
  );

  app.get(
    "/api/chat/rockbot/computer/:chatId/frame",
    runStatusRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      try {
        const bytes = await getComputerService().frame(ownerKey, chatId);
        if (!bytes) return res.status(404).json({ message: "No live screen found." });
        const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
        res.setHeader("Content-Type", jpeg ? "image/jpeg" : "image/png");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return res.end(Buffer.from(bytes));
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 240)
              : "The screen capture is unavailable.",
        });
      }
    },
  );

  app.post(
    "/api/chat/rockbot/runs/:chatId/cancel",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const ownerKey =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const chatId = String(req.params.chatId ?? "").trim().slice(0, 80);
      if (!chatId) return res.status(400).json({ message: "Missing chat id." });
      const run = getRockbotRun(ownerKey, chatId);
      if (!run) return res.status(404).json({ message: "No active RockBot run." });
      cancelRockbotRun(run);
      return res.json({ ok: true });
    },
  );

  app.post(
    "/api/chat/rockbot/permissions/:id",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const decision = req.body?.decision;
      if (decision !== "allow_once" && decision !== "allow_session" && decision !== "deny") {
        return res.status(400).json({ message: "Choose allow or deny." });
      }
      const owner =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const id = String(req.params.id ?? "");
      if (!id || !resolveRockbotPermission(id, owner, decision)) {
        return res.status(404).json({ message: "That request has expired." });
      }
      return res.json({ ok: true });
    },
  );

  app.post(
    "/api/chat/rockbot/input/:id",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const answer = req.body?.answer;
      if (typeof answer !== "string" || !answer.trim()) {
        return res.status(400).json({ message: "Choose or type an answer." });
      }
      const owner =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const id = String(req.params.id ?? "");
      if (!id || !resolveRockbotInput(id, owner, answer.slice(0, 2_000))) {
        return res.status(404).json({ message: "That request has expired." });
      }
      return res.json({ ok: true });
    },
  );

  app.post(
    "/api/chat/v16/actions/:id/confirm",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const approved = req.body?.approved === true;
      const owner =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const id = String(req.params.id ?? "");
      if (!id || !resolveAction(id, owner, approved)) {
        return res.status(404).json({ message: "That confirmation has expired." });
      }
      return res.json({ ok: true });
    },
  );

  app.post(
    "/api/chat/v16/input/:id",
    chatRateLimiter,
    async (req: Request, res: Response) => {
      const values = req.body?.values;
      if (!values || typeof values !== "object" || Array.isArray(values)) {
        return res.status(400).json({ message: "Enter the missing details first." });
      }
      const owner =
        (req.user as { id?: string } | undefined)?.id ?? clientKey(req);
      const id = String(req.params.id ?? "");
      if (!id || !resolveInput(id, owner, values as Record<string, unknown>)) {
        return res.status(404).json({ message: "That request has expired." });
      }
      return res.json({ ok: true });
    },
  );
}
